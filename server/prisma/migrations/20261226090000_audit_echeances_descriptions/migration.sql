-- Audit du 25/12/2026. Rejouable : chaque instruction ne touche que les lignes encore à corriger.

-- ARG-7 : une échéance qui a porté une facture n'est plus jamais facturée seule. Les liens existants sont marqués ; une
-- facture supprimée avant cette migration n'a laissé aucune trace.
ALTER TABLE "echeances" ADD COLUMN IF NOT EXISTS "deja_facturee" BOOLEAN NOT NULL DEFAULT false;
UPDATE "echeances" SET "deja_facturee" = true WHERE "facture_id" IS NOT NULL AND NOT "deja_facturee";

-- ARG-4 : paiements détachés par une ancienne suppression de fiche. Marque sûre : un paiement constaté en jeu porte
-- toujours les clés playerDiscord et playerName (même vides), seule la suppression d'une fiche les retire.
-- Les ventes ne sont pas reprises : rien ne distingue à coup sûr une vente détachée d'une vente jamais rattachée.
UPDATE "factures" SET "details" = "details" - 'description'
WHERE "source" = 'monitoring' AND "employe_id" IS NULL AND jsonb_typeof("details") = 'object'
  AND jsonb_exists("details", 'description') AND NOT jsonb_exists("details", 'playerDiscord') AND NOT jsonb_exists("details", 'playerName');
