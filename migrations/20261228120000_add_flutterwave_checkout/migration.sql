-- CreateTable
CREATE TABLE "FlutterwaveCheckout" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "txRef" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "customerEmail" TEXT NOT NULL,
    "flutterwavePlanId" INTEGER,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "FlutterwaveCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FlutterwaveCheckout_txRef_key" ON "FlutterwaveCheckout"("txRef");

-- CreateIndex
CREATE INDEX "FlutterwaveCheckout_userId_idx" ON "FlutterwaveCheckout"("userId");

-- CreateIndex
CREATE INDEX "FlutterwaveCheckout_customerEmail_idx" ON "FlutterwaveCheckout"("customerEmail");

-- AddForeignKey
ALTER TABLE "FlutterwaveCheckout" ADD CONSTRAINT "FlutterwaveCheckout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
