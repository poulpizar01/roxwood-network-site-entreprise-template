-- Paliers de prime communs à tous les grades (remplacent primes_palier_grades, un jeu par grade).
CREATE TABLE "paliers_prime" (
    "id" SERIAL NOT NULL,
    "domaine" VARCHAR(10) NOT NULL,
    "seuil" INTEGER NOT NULL,
    "prime" INTEGER NOT NULL,
    CONSTRAINT "paliers_prime_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "paliers_prime_domaine_seuil_key" ON "paliers_prime"("domaine", "seuil");

-- Reprise : un seuil réglé sur plusieurs grades garde sa plus haute prime (personne ne perd de prime).
INSERT INTO "paliers_prime" ("domaine", "seuil", "prime")
SELECT "domaine", "seuil", MAX("prime") FROM "primes_palier_grades" GROUP BY "domaine", "seuil";

-- Le quota d'un grade devient un palier : un quota existant sans palier devient un palier sans prime.
INSERT INTO "paliers_prime" ("domaine", "seuil", "prime")
SELECT 'run', "quota", 0 FROM "runs_quota_grades" WHERE "quota" > 0 GROUP BY "quota"
ON CONFLICT ("domaine", "seuil") DO NOTHING;
INSERT INTO "paliers_prime" ("domaine", "seuil", "prime")
SELECT 'facture', "quota", 0 FROM "factures_quota_grades" WHERE "quota" > 0 GROUP BY "quota"
ON CONFLICT ("domaine", "seuil") DO NOTHING;

DROP TABLE "primes_palier_grades";
