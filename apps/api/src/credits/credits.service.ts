import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCreditDto } from './dto/create-credit.dto';
import { AddPaymentDto } from './dto/add-payment.dto';

@Injectable()
export class CreditsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createCreditDto: CreateCreditDto) {
    return this.prisma.credit.create({
      data: createCreditDto,
    });
  }

  async findAll(tenantId: string, customerId?: string) {
    const where: any = { tenantId };
    if (customerId) {
      where.customerId = customerId;
    }

    return this.prisma.credit.findMany({
      where,
      include: {
        customer: true,
        sale: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const credit = await this.prisma.credit.findUnique({
      where: { id },
      include: {
        customer: true,
        sale: true,
        payments: true,
      },
    });

    if (!credit) {
      throw new NotFoundException(`Credit with ID ${id} not found`);
    }

    return credit;
  }

  async addPayment(id: string, dto: AddPaymentDto, tenantId: string, userId: string) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "CashShift" WHERE "openedById"=$1 AND "status"=\'OPEN\' FOR UPDATE', userId);
      const shift = await tx.cashShift.findFirst({ where: { openedById: userId, status: 'OPEN', branch: { tenantId } } });
      if (!shift || dto.cashShiftId && dto.cashShiftId !== shift.id) throw new BadRequestException('Abre tu propia caja antes de registrar el abono.');
      await tx.$queryRawUnsafe('SELECT "id" FROM "Credit" WHERE "id"=$1 FOR UPDATE', id);
      const credit = await tx.credit.findFirst({ where: { id, tenantId } });
      if (!credit) throw new NotFoundException('Credito no encontrado.');
      if (credit.status === 'PAID' || dto.amount > credit.balance) throw new BadRequestException('El abono supera el saldo pendiente.');
      await tx.creditPayment.create({ data: { creditId: id, amount: dto.amount, paymentMethod: dto.paymentMethod, cashShiftId: shift.id } });
      const balance = credit.balance - dto.amount;
      return tx.credit.update({ where: { id }, data: { balance, status: balance <= 0 ? 'PAID' : 'OPEN' }, include: { payments: true } });
    });
  }
}
