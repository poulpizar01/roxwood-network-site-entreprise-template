-- AlterTable
ALTER TABLE "historique_employes" ADD COLUMN "compte_id" INTEGER;

-- Factures de la boutique : lien indexé vers leur commande (« Mes commandes » ne parcourt plus toutes les factures)
ALTER TABLE "factures" ADD COLUMN "commande_id" INTEGER;
CREATE INDEX "factures_commande_id_idx" ON "factures"("commande_id");

-- Reprise : la dernière facture de chaque commande, puis toute facture boutique qui porte son commandeId (figé à la création),
-- puis les avoirs, qui suivent leur facture d'origine
UPDATE "factures" f SET "commande_id" = c."id" FROM "commandes" c WHERE c."facture_id" = f."id" AND f."source" = 'boutique';
UPDATE "factures" SET "commande_id" = ("details"->>'commandeId')::integer
  WHERE "source" = 'boutique' AND "commande_id" IS NULL AND jsonb_typeof("details") = 'object' AND "details"->>'commandeId' ~ '^[0-9]{1,9}$';
UPDATE "factures" a SET "commande_id" = o."commande_id" FROM "factures" o
  WHERE a."avoir_de_id" = o."id" AND a."source" = 'boutique' AND a."commande_id" IS NULL AND o."commande_id" IS NOT NULL;
