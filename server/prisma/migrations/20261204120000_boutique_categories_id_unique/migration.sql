-- Catégories du catalogue : une table gérée comme les types de contrat (au lieu d'un texte libre par article).
-- Les textes existants deviennent des catégories, chaque article est relié à la sienne.
CREATE TABLE "categories_catalogue" (
    "id" SERIAL NOT NULL,
    "nom" VARCHAR(40) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "categories_catalogue_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "categories_catalogue_nom_key" ON "categories_catalogue"("nom");

INSERT INTO "categories_catalogue" ("nom", "position")
SELECT "nom", (ROW_NUMBER() OVER (ORDER BY "nom"))::int - 1
FROM (SELECT DISTINCT btrim("categorie") AS "nom" FROM "catalogue_factures" WHERE btrim("categorie") <> '') AS c;

ALTER TABLE "catalogue_factures" ADD COLUMN "categorie_id" INTEGER;
UPDATE "catalogue_factures" a SET "categorie_id" = c."id" FROM "categories_catalogue" c WHERE c."nom" = btrim(a."categorie");
ALTER TABLE "catalogue_factures" DROP COLUMN "categorie";
ALTER TABLE "catalogue_factures" ADD CONSTRAINT "catalogue_factures_categorie_id_fkey" FOREIGN KEY ("categorie_id") REFERENCES "categories_catalogue"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ID Unique du personnage, saisi par le client à la commande (vide pour les commandes déjà passées)
ALTER TABLE "commandes" ADD COLUMN "id_unique" VARCHAR(40) NOT NULL DEFAULT '';
