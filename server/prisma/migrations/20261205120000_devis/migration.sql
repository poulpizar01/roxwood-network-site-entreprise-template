-- Devis : une facture marquée « devis », exclue de tous les totaux tant qu'elle n'est pas devenue facture (aucune donnée à reprendre).
ALTER TABLE "factures" ADD COLUMN "nature" VARCHAR(10) NOT NULL DEFAULT 'facture';
ALTER TABLE "factures" ADD COLUMN "demande_id" INTEGER;
ALTER TABLE "factures" ADD COLUMN "issue_du_devis" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "factures" ADD COLUMN "devis_refuse_le" TIMESTAMPTZ(6);
ALTER TABLE "factures" ADD COLUMN "devis_refuse_par" VARCHAR(100);
CREATE INDEX "factures_demande_id_idx" ON "factures"("demande_id");
CREATE INDEX "factures_nature_idx" ON "factures"("nature");
