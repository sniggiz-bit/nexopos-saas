-- Do not change balances or silently close pre-existing duplicate turns.
-- If duplicates exist, reconcile them before applying this migration.
CREATE UNIQUE INDEX "CashShift_one_open_per_cashier"
  ON "CashShift" ("openedById") WHERE "status" = 'OPEN';
CREATE INDEX "CashShift_branchId_status_openedById_idx"
  ON "CashShift" ("branchId", "status", "openedById");
CREATE INDEX "Sale_cashShiftId_status_idx" ON "Sale" ("cashShiftId", "status");
CREATE INDEX "Payment_saleId_idx" ON "Payment" ("saleId");
CREATE INDEX "CreditPayment_cashShiftId_idx" ON "CreditPayment" ("cashShiftId");
