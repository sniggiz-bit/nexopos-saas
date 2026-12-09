import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ShiftsService } from './shifts.service';
import { ShiftReportService } from './shift-report.service';
import { SalesService } from '../sales/sales.service';
import { CreditsService } from '../credits/credits.service';

const tenantId = 'company';
const branchId = 'branch';
function fixture(owner = 'alice') {
  return {
    id: `shift-${owner}`, branchId, openedById: owner, status: 'OPEN', initialAmount: new Prisma.Decimal(1000),
    startTime: new Date(), branch: { id: branchId, tenantId, name: 'Local' },
    openedBy: { name: owner, email: `${owner}@test.cl` }, creditPayments: [], sales: [],
  };
}
function database() {
  const tx: any = {
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'alice', tenantId, branchId, role: 'CASHIER' }), findUnique: jest.fn().mockResolvedValue({ name: 'alice' }) },
    branch: { findFirst: jest.fn().mockResolvedValue({ id: branchId }) },
    cashShift: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), aggregate: jest.fn(), findMany: jest.fn() },
    dteConfig: { findUnique: jest.fn().mockResolvedValue(null) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'product', price: 100 }]) },
    inventory: { findUnique: jest.fn().mockResolvedValue({ quantity: new Prisma.Decimal(10) }) },
    stockMovement: { updateMany: jest.fn() },
    sale: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    payment: { groupBy: jest.fn(), createMany: jest.fn() },
    credit: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    creditPayment: { create: jest.fn() },
  };
  tx.$transaction = jest.fn(async cb => cb(tx));
  return tx;
}

describe('Independent cashier shifts', () => {
  let db: ReturnType<typeof database>;
  let service: ShiftsService;
  beforeEach(() => { db = database(); service = new ShiftsService(db, new ShiftReportService()); });

  it('opens independent drawers in the same branch and retries without replacing the initial balance', async () => {
    const shifts: any[] = [];
    db.cashShift.findFirst.mockImplementation(async ({ where }) => shifts.find(s => s.openedById === where.openedById));
    db.cashShift.create.mockImplementation(async ({ data }) => { const shift = { id: `shift-${data.openedById}`, ...data }; shifts.push(shift); return shift; });
    const alice = await service.openShift(tenantId, branchId, 'alice', 1000);
    const bob = await service.openShift(tenantId, branchId, 'bob', 2000);
    expect(alice.id).not.toBe(bob.id);
    expect((await service.openShift(tenantId, branchId, 'alice', 9999)).initialAmount).toBe(1000);
    expect(shifts).toHaveLength(2);
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), 'alice');
  });

  it('rejects opening a second drawer in another branch', async () => {
    db.cashShift.findFirst.mockResolvedValue({ ...fixture(), branchId: 'other' });
    await expect(service.openShift(tenantId, branchId, 'alice', 0)).rejects.toBeInstanceOf(ConflictException);
    expect(db.cashShift.create).not.toHaveBeenCalled();
  });

  it('looks up only the authenticated cashier in the authenticated company', async () => {
    await service.getCurrentShift(branchId, tenantId, 'bob');
    expect(db.cashShift.findFirst).toHaveBeenCalledWith({ where: { branchId, openedById: 'bob', branch: { tenantId }, status: 'OPEN' } });
  });

  it('cannot close another cashier drawer', async () => {
    db.cashShift.findUnique.mockResolvedValue(fixture('bob'));
    await expect(service.closeShift('shift-bob', 'alice', 1000, tenantId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.cashShift.update).not.toHaveBeenCalled();
  });

  it('cannot close or read a drawer from another company', async () => {
    db.cashShift.findUnique.mockResolvedValue(fixture());
    await expect(service.closeShift('shift-alice', 'alice', 1000, 'other')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getShiftSummary('shift-alice', 'other', 'alice', 'TENANT_ADMIN')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('prevents a cashier from reading another cashier summary', async () => {
    db.cashShift.findUnique.mockResolvedValue(fixture('bob'));
    await expect(service.getShiftSummary('shift-bob', tenantId, 'alice', 'CASHIER')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('restricts managers to their assigned branch', async () => {
    db.cashShift.findUnique.mockResolvedValue(fixture());
    await expect(service.getShiftSummary('shift-alice', tenantId, 'manager', 'MANAGER', 'other-branch')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('summarizes all open drawers using database aggregates', async () => {
    db.cashShift.aggregate.mockResolvedValue({ _count: 2, _sum: { initialAmount: new Prisma.Decimal(3000) } });
    db.payment.groupBy.mockResolvedValueOnce([{ paymentMethod: 'EFECTIVO', _sum: { amount: 500 } }]).mockResolvedValueOnce([{ paymentMethod: 'EFECTIVO', _sum: { amount: 100 } }]);
    const overview = await service.getOpenOverview(tenantId, branchId);
    expect(overview).toEqual({ active: true, openCashiers: 2, initialAmount: 3000, paymentMethods: { EFECTIVO: 400, DEBITO: 0, CREDITO: 0, TRANSFERENCIA: 0 } });
    expect(db.cashShift.findMany).not.toHaveBeenCalled();
  });

  it('counts only this drawer sales, refunds and cash credit collections at closing', async () => {
    const shift: any = fixture();
    shift.sales = [
      { status: 'COMPLETED', dteType: 0, payments: [{ paymentMethod: 'EFECTIVO', amount: 500 }] },
      { status: 'COMPLETED', dteType: 61, payments: [{ paymentMethod: 'EFECTIVO', amount: 100 }] },
      { status: 'PRE_SALE', dteType: 0, payments: [{ paymentMethod: 'EFECTIVO', amount: 9999 }] },
    ];
    shift.creditPayments = [{ paymentMethod: 'EFECTIVO', amount: 200 }, { paymentMethod: 'DEBITO', amount: 300 }];
    db.cashShift.findUnique.mockResolvedValue(shift);
    db.cashShift.update.mockImplementation(async ({ data }) => ({ ...shift, ...data }));
    const result = await service.closeShift(shift.id, 'alice', 1600, tenantId);
    expect(result.shift.expectedAmount).toBe(1600);
    expect(result.shift.difference).toBe(0);
    expect(result.textReport).toContain('ABONOS EFECT.');
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), shift.id);
  });
});

describe('Sales belong to the operator receiving payment', () => {
  let db: ReturnType<typeof database>;
  let service: SalesService;
  const request = { tenantId, branchId, userId: 'alice', cashShiftId: 'shift-alice', items: [{ productId: 'product', quantity: 1, price: 100 }], payments: [{ paymentMethod: 'EFECTIVO' as any, amount: 100 }], dteType: 0 };
  beforeEach(() => {
    db = database();
    service = new SalesService(db, {} as any, {} as any, {} as any, { logMovement: jest.fn() } as any, { emit: jest.fn() } as any, {} as any);
    jest.spyOn(service as any, 'emitDteAndReceipt').mockResolvedValue(undefined);
    db.cashShift.findFirst.mockResolvedValue(fixture());
    db.sale.create.mockImplementation(async ({ data }) => ({ id: 'sale', ...data }));
    db.sale.findUnique.mockResolvedValue({ id: 'sale' });
  });

  it('selects the operator drawer and preserves the requested shift identity', async () => {
    await service.createSale(request);
    expect(db.cashShift.findFirst).toHaveBeenCalledWith({ where: { branchId, branch: { tenantId }, openedById: 'alice', status: 'OPEN', id: 'shift-alice' } });
    expect(db.sale.create.mock.calls[0][0].data.cashShiftId).toBe('shift-alice');
    expect(db.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE OF cs'), 'alice', branchId, tenantId);
    expect(db.$queryRawUnsafe).not.toHaveBeenCalledWith(expect.stringContaining('"Tenant" WHERE "id"=$1 FOR UPDATE'), tenantId);
  });

  it('does not attach a sale to another cashier or a closed previous shift', async () => {
    db.cashShift.findFirst.mockResolvedValue(null);
    await expect(service.createSale({ ...request, cashShiftId: 'shift-bob' })).rejects.toBeInstanceOf(BadRequestException);
    expect(db.sale.create).not.toHaveBeenCalled();
  });

  it('refuses mismatched offline operator and shift references', async () => {
    const offline = { id: 'offline', shiftId: 'shift-bob', operatorId: 'alice', recordedAt: new Date().toISOString() };
    await expect(service.createSale({ ...request, offline })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.createSale({ ...request, cashShiftId: undefined, offline: { ...offline, operatorId: 'bob' } })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses unique movement references so simultaneous cashiers cannot rewrite each other ledger', async () => {
    await service.createSale(request);
    await service.createSale(request);
    const references = db.stockMovement.updateMany.mock.calls.map(([arg]) => arg.where.reference);
    expect(new Set(references).size).toBe(2);
  });

  it('collects a pre-sale into the current cashier shift', async () => {
    const sale = { id: 'presale', tenantId, branchId, status: 'PRE_SALE', total: 100 };
    db.sale.findFirst.mockResolvedValue(sale);
    await service.completePreSale('presale', tenantId, request.payments, 'alice');
    expect(db.sale.update).toHaveBeenCalledWith({ where: { id: 'presale' }, data: { status: 'COMPLETED', cashShiftId: 'shift-alice', userId: 'alice' } });
  });
});

describe('Credit collections', () => {
  it('rejects another cashier drawer and serializes balance changes', async () => {
    const db = database();
    const service = new CreditsService(db);
    db.cashShift.findFirst.mockResolvedValue(fixture());
    await expect(service.addPayment('credit', { amount: 100, paymentMethod: 'EFECTIVO', cashShiftId: 'shift-bob' }, tenantId, 'alice')).rejects.toBeInstanceOf(BadRequestException);
    db.credit.findFirst.mockResolvedValue({ id: 'credit', balance: 500, status: 'OPEN' });
    await service.addPayment('credit', { amount: 100, paymentMethod: 'EFECTIVO' }, tenantId, 'alice');
    expect(db.creditPayment.create).toHaveBeenCalledWith({ data: { creditId: 'credit', cashShiftId: 'shift-alice', amount: 100, paymentMethod: 'EFECTIVO' } });
    expect(db.credit.update).toHaveBeenCalledWith(expect.objectContaining({ data: { balance: 400, status: 'OPEN' } }));
  });
});
