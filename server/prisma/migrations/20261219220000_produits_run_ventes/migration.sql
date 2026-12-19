-- Produits vendus en run, ventes ajoutées à la main et leur journal. Les ventes existantes comptent comme avant : sans
-- produit, dans le quota, ni à la main ni supprimées.
CREATE TABLE "produits_run" (
    "id" SERIAL NOT NULL,
    "nom" VARCHAR(40) NOT NULL,
    "compte" BOOLEAN NOT NULL DEFAULT true,
    "retire" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "produits_run_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "runs" ADD COLUMN "produit_id" INTEGER,
  ADD COLUMN "hors_quota" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "manuelle" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "motif" VARCHAR(200) NOT NULL DEFAULT '',
  ADD COLUMN "cle_saisie" VARCHAR(60),
  ADD COLUMN "supprimee_le" TIMESTAMPTZ(6),
  ADD COLUMN "journal" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "maj_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "runs_cle_saisie_key" ON "runs"("cle_saisie");
-- « Régler le quota » : aux grades qui réglaient les objectifs dans Paramètres et voient la page Quota
UPDATE "grades" SET "permissions" = array_append("permissions", 'quota-parametrer')
  WHERE 'parametres' = ANY("permissions") AND 'rh-voir' = ANY("permissions") AND NOT 'quota-parametrer' = ANY("permissions");
