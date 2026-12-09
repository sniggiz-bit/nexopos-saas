import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ShiftReportService, ShiftSummary } from './shift-report.service';

@Injectable()
export class ShiftsService {
  constructor(
    private prisma: PrismaService,
    private shiftReportService: ShiftReportService,
  ) { }

  async openShift(
    tenantId: string,
    branchId: string,
    userId: string,
    initialAmount: number,
  ) {
    return this.prisma.$transaction(async tx => {
      // Serialize openings for this operator, without blocking other cashiers.
      await tx.$queryRawUnsafe('SELECT "id" FROM "User" WHERE "id"=$1 FOR UPDATE', userId);
      const operator = await tx.user.findFirst({ where: { id: userId, tenantId, isActive: true } });
      const branch = await tx.branch.findFirst({ where: { id: branchId, tenantId, isActive: true } });
      if (!operator || !branch || !['TENANT_ADMIN', 'SUPER_ADMIN'].includes(operator.role) && operator.branchId !== branchId) {
        throw new ForbiddenException('El cajero no puede operar en esta sucursal.');
      }
      const existing = await tx.cashShift.findFirst({ where: { openedById: userId, status: 'OPEN' } });
      if (existing) {
        if (existing.branchId !== branchId) throw new ConflictException('Ya tienes una caja abierta en otra sucursal. Cierrala antes de continuar.');
        return existing; // Retrying an opening never overwrites the initial amount.
      }
      return tx.cashShift.create({ data: { branchId, openedById: userId, initialAmount, status: 'OPEN' } });
    });
  }

  async closeShift(shiftId: string, userId: string, finalAmount: number, tenantId: string) {
    return this.prisma.$transaction((tx) => this.closeLockedShift(tx, shiftId, userId, finalAmount, tenantId));
  }

  private async closeLockedShift(tx: Prisma.TransactionClient, shiftId: string, userId: string, finalAmount: number, tenantId: string) {
    await tx.$queryRawUnsafe('SELECT "id" FROM "CashShift" WHERE "id"=$1 FOR UPDATE', shiftId);
    const shift = await tx.cashShift.findUnique({
      where: { id: shiftId },
      include: {
        sales: { select: { status: true, dteType: true, dteFolio: true,
          payments: { select: { paymentMethod: true, amount: true } } } },
        branch: true,
        creditPayments: true,
        openedBy: true, // Include User relation
      },
    });

    if (!shift) {
      throw new NotFoundException('Shift not found');
    }

    if (shift.branch.tenantId !== tenantId || shift.openedById !== userId) {
      throw new ForbiddenException('Solo puedes cerrar tu propia caja.');
    }

    if (shift.status !== 'OPEN') {
      throw new BadRequestException('Shift is already closed');
    }

    // Calculate totals per payment method
    const totalsByMethod = {
      EFECTIVO: 0,
      DEBITO: 0,
      CREDITO: 0,
      TRANSFERENCIA: 0,
    };

    let totalSales = 0;
    let dteCount = 0;
    let ticketCount = 0;

    shift.sales.forEach((sale) => {
      if (sale.status !== 'COMPLETED') return;

      const isRefund = sale.dteType === 61;

      // Count documents
      if (!isRefund) {
        if (sale.dteFolio) {
          dteCount++;
        } else {
          ticketCount++;
        }
      }

      sale.payments.forEach((payment) => {
        const method = payment.paymentMethod as keyof typeof totalsByMethod;
        if (method in totalsByMethod) {
          if (isRefund) {
            totalsByMethod[method] -= payment.amount;
            totalSales -= payment.amount;
          } else {
            totalsByMethod[method] += payment.amount;
            totalSales += payment.amount;
          }
        }
      });
    });

    // Tax calculations (Assuming 19% IVA is included in gross total)
    const totalNet = Math.round(totalSales / 1.19);
    const totalIva = totalSales - totalNet;

    // Expected = Initial + Cash Sales
    const expectedAmount =
      Number(shift.initialAmount) + totalsByMethod.EFECTIVO + shift.creditPayments.filter(p => p.paymentMethod === 'EFECTIVO').reduce((sum, p) => sum + p.amount, 0);
    const difference = finalAmount - expectedAmount;

    // Get closer name (current user) - ideally we should fetch the user, but for now we might use ID or fetch it.
    // Let's fetch the user to get the name for the report
    const closer = await tx.user.findUnique({ where: { id: userId } });

    const summary: ShiftSummary = {
      shiftId: shift.id,
      openedBy: shift.openedBy.name || shift.openedBy.email,
      closedBy: closer?.name || closer?.email || userId,
      startTime: shift.startTime,
      endTime: new Date(),
      initialAmount: Number(shift.initialAmount),
      finalAmount,
      expectedAmount,
      difference,
      totalSales,
      creditCollections: shift.creditPayments.filter(p => p.paymentMethod === 'EFECTIVO').reduce((sum, p) => sum + p.amount, 0),
      paymentMethods: totalsByMethod,
      taxSummary: {
        totalNet,
        totalIva,
        totalGross: totalSales,
      },
      documents: {
        dtes: dteCount,
        tickets: ticketCount,
      },
    };

    const textReport = this.shiftReportService.generateTextReport(
      summary,
      shift.branch.name,
    );

    const updatedShift = await tx.cashShift.update({
      where: { id: shiftId },
      data: {
        endTime: summary.endTime,
        closedById: userId,
        finalAmount,
        expectedAmount,
        difference,
        status: 'CLOSED',
        metadata: summary as any, // Store summary in JSON field
      },
    });

    return {
      shift: updatedShift,
      textReport,
    };
  }

  async getCurrentShift(branchId: string, tenantId: string, userId: string) {
    return this.prisma.cashShift.findFirst({
      where: {
        branchId,
        branch: { tenantId },
        openedById: userId,
        status: 'OPEN',
      },
    });
  }

  async getOpenShifts(tenantId: string, branchId?: string) {
    return this.prisma.cashShift.findMany({
      where: { status: 'OPEN', branch: { tenantId }, ...(branchId ? { branchId } : {}) },
      select: { id: true, branchId: true, openedById: true, initialAmount: true, startTime: true,
        openedBy: { select: { name: true, email: true } }, branch: { select: { name: true } } },
      orderBy: { startTime: 'asc' },
    });
  }

  async getOpenOverview(tenantId: string, branchId?: string) {
    const where = { status: 'OPEN', branch: { tenantId }, ...(branchId ? { branchId } : {}) };
    const sale = { status: 'COMPLETED', cashShift: where };
    const [shifts, payments, refunds] = await Promise.all([
      this.prisma.cashShift.aggregate({ where, _count: true, _sum: { initialAmount: true } }),
      this.prisma.payment.groupBy({ by: ['paymentMethod'], where: { sale: { ...sale, dteType: { not: 61 } } }, _sum: { amount: true } }),
      this.prisma.payment.groupBy({ by: ['paymentMethod'], where: { sale: { ...sale, dteType: 61 } }, _sum: { amount: true } }),
    ]);
    const paymentMethods = { EFECTIVO: 0, DEBITO: 0, CREDITO: 0, TRANSFERENCIA: 0 };
    for (const [rows, sign] of [[payments, 1], [refunds, -1]] as const) {
      for (const row of rows) if (row.paymentMethod in paymentMethods) paymentMethods[row.paymentMethod] += sign * Number(row._sum?.amount ?? 0);
    }
    return { active: shifts._count > 0, openCashiers: shifts._count, initialAmount: Number(shifts._sum.initialAmount ?? 0), paymentMethods };
  }

  async getShiftHistory(
    tenantId: string,
    branchId?: string,
    page = 1,
    limit = 20,
    from?: string,
    to?: string,
    userId?: string,
  ) {
    const where: Record<string, any> = {
      status: 'CLOSED',
      branch: { tenantId },
    };

    if (branchId) where.branchId = branchId;
    if (userId) where.openedById = userId;

    if (from || to) {
      where.startTime = {};
      if (from) where.startTime.gte = new Date(from);
      if (to) where.startTime.lte = new Date(`${to}T23:59:59`);
    }

    const [total, shifts] = await Promise.all([
      this.prisma.cashShift.count({ where }),
      this.prisma.cashShift.findMany({
        where,
        orderBy: { startTime: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          openedBy: { select: { name: true, email: true } },
          closedBy: { select: { name: true, email: true } },
          branch: { select: { name: true } },
        },
      }),
    ]);

    return {
      data: shifts,
      total,
      page,
      lastPage: Math.ceil(total / limit) || 1,
    };
  }

  async getShiftSummary(shiftId: string, tenantId: string, userId: string, role: string, actorBranchId?: string) {
    const shift = await this.prisma.cashShift.findUnique({
      where: { id: shiftId },
      include: {
        sales: { select: { status: true, dteType: true, payments: { select: { paymentMethod: true, amount: true } } } },
        openedBy: true,
        branch: true,
        creditPayments: true,
      },
    });

    if (!shift || shift.branch.tenantId !== tenantId) throw new NotFoundException('Caja no encontrada.');
    if (role === 'MANAGER' && shift.branchId !== actorBranchId) throw new ForbiddenException('Solo puedes consultar cajas de tu sucursal.');
    if (role === 'CASHIER' && shift.openedById !== userId) throw new ForbiddenException('Solo puedes consultar tu propia caja.');

    const totalsByMethod = { EFECTIVO: 0, DEBITO: 0, CREDITO: 0, TRANSFERENCIA: 0 };
    let totalSales = 0;

    shift.sales.forEach((sale) => {
      if (sale.status !== 'COMPLETED') return;

      const isRefund = sale.dteType === 61;

      sale.payments.forEach((payment) => {
        const method = payment.paymentMethod as keyof typeof totalsByMethod;
        if (method in totalsByMethod) {
          if (isRefund) {
            totalsByMethod[method] -= Number(payment.amount);
            totalSales -= Number(payment.amount);
          } else {
            totalsByMethod[method] += Number(payment.amount);
            totalSales += Number(payment.amount);
          }
        }
      });
    });

    return {
      openedBy: shift.openedBy?.name || shift.openedBy?.email || 'Desconocido',
      initialAmount: Number(shift.initialAmount),
      salesCount: shift.sales.length,
      totalSales,
      creditCollections: shift.creditPayments.filter(p => p.paymentMethod === 'EFECTIVO').reduce((sum, p) => sum + p.amount, 0),
      paymentMethods: totalsByMethod,
      expectedAmount: Number(shift.initialAmount) + totalsByMethod.EFECTIVO + shift.creditPayments.filter(p => p.paymentMethod === 'EFECTIVO').reduce((sum, p) => sum + p.amount, 0),
    };
  }
}
