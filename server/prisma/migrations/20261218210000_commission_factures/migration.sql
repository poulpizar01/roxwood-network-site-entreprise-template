-- Commission de l'émetteur d'une facture saisie à la main : taux figé sur la facture (en dixièmes de pour cent, 50 = 5 %),
-- émetteur facultatif, trace de ses changements. Les factures existantes gardent un taux vide : aucune commission.
ALTER TABLE "factures" ADD COLUMN "emetteur_id" INTEGER, ADD COLUMN "commission_taux" INTEGER, ADD COLUMN "emetteur_journal" JSONB;
CREATE INDEX "factures_emetteur_id_idx" ON "factures"("emetteur_id");
