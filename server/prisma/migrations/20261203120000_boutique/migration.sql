-- Boutique (module « boutique ») : articles en vente dans le catalogue de facturation, commandes, salon de chaque client.

ALTER TABLE "catalogue_factures"
  ADD COLUMN "en_boutique" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "disponible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "categorie" VARCHAR(40) NOT NULL DEFAULT '',
  ADD COLUMN "description" VARCHAR(160) NOT NULL DEFAULT '';

CREATE TABLE "commandes" (
  "id" SERIAL NOT NULL,
  "statut" VARCHAR(12) NOT NULL DEFAULT 'recue',
  "discord_id" VARCHAR(22) NOT NULL,
  "pseudo_discord" VARCHAR(100) NOT NULL,
  "nom" VARCHAR(80) NOT NULL,
  "reception" VARCHAR(10) NOT NULL,
  "precision" VARCHAR(500) NOT NULL DEFAULT '',
  "lignes" JSONB NOT NULL,
  "sous_total" INTEGER NOT NULL,
  "livraison" INTEGER NOT NULL DEFAULT 0,
  "total" INTEGER NOT NULL,
  "notes" VARCHAR(2000) NOT NULL DEFAULT '',
  "journal" JSONB NOT NULL DEFAULT '[]',
  "facture_id" INTEGER,
  "annulee_par" VARCHAR(100),
  "annulee_le" TIMESTAMPTZ(6),
  "motif" VARCHAR(200),
  "terminee_le" TIMESTAMPTZ(6),
  "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "commandes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "commandes_facture_id_key" ON "commandes"("facture_id");
CREATE INDEX "commandes_statut_cree_le_idx" ON "commandes"("statut", "cree_le" DESC);
CREATE INDEX "commandes_discord_id_idx" ON "commandes"("discord_id");

CREATE TABLE "salons_clients" (
  "discord_id" VARCHAR(22) NOT NULL,
  "salon_id" VARCHAR(22) NOT NULL,
  "maj_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "salons_clients_pkey" PRIMARY KEY ("discord_id")
);

-- salon de chaque client : repris de sa demande la plus récente qui en a un (un seul salon par personne désormais)
INSERT INTO "salons_clients" ("discord_id", "salon_id")
SELECT DISTINCT ON ("discord_id") "discord_id", "salon_discord_id" FROM "demandes"
WHERE "salon_discord_id" IS NOT NULL ORDER BY "discord_id", "cree_le" DESC;
