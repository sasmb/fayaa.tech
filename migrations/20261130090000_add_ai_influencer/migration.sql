-- CreateTable
CREATE TABLE "AiInfluencer" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "design" JSONB NOT NULL,
    "prompt" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "resolution" TEXT NOT NULL DEFAULT '720p',
    "batchSize" INTEGER NOT NULL DEFAULT 1,
    "referenceImageUrl" TEXT,
    "model" TEXT NOT NULL,
    "requestId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "error" TEXT,
    "sheetUrls" TEXT[],
    "selectedSheetUrl" TEXT,
    "creditCost" INTEGER NOT NULL,
    "creditsCharged" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AiInfluencer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiInfluencer_requestId_key" ON "AiInfluencer"("requestId");

-- CreateIndex
CREATE INDEX "AiInfluencer_userId_createdAt_idx" ON "AiInfluencer"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiInfluencer_status_idx" ON "AiInfluencer"("status");

-- AddForeignKey
ALTER TABLE "AiInfluencer" ADD CONSTRAINT "AiInfluencer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
