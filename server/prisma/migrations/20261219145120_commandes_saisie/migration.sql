-- AlterTable
ALTER TABLE "commandes" ADD COLUMN     "cle_saisie" VARCHAR(64),
ADD COLUMN     "devis_id" INTEGER,
ADD COLUMN     "origine" VARCHAR(8) NOT NULL DEFAULT 'en_ligne',
ADD COLUMN     "reduction" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "saisie_par_id" INTEGER,
ALTER COLUMN "discord_id" DROP NOT NULL,
ALTER COLUMN "pseudo_discord" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "commandes_cle_saisie_key" ON "commandes"("cle_saisie");

-- CreateIndex
CREATE UNIQUE INDEX "commandes_devis_id_key" ON "commandes"("devis_id");

