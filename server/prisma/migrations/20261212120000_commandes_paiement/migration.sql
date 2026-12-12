-- AlterTable
ALTER TABLE "commandes" ADD COLUMN     "payee_le" TIMESTAMPTZ(6),
ADD COLUMN     "remboursee_le" TIMESTAMPTZ(6);
