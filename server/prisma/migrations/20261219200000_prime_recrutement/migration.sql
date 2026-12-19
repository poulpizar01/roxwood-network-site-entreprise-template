-- Prime de recrutement : une ligne par fiche créée par une candidature acceptée, montant figé à l'embauche. Les fiches
-- existantes n'en ont pas : rien n'est payé pour le passé.
ALTER TABLE "rh_arrivees_bot" ADD COLUMN "recruteur_discord_id" VARCHAR(30) NOT NULL DEFAULT '';

CREATE TABLE "primes_recrutement" (
    "id" SERIAL NOT NULL,
    "employe_id" INTEGER NOT NULL,
    "recruteur_id" INTEGER,
    "montant" INTEGER NOT NULL,
    "semaine" DATE NOT NULL,
    "sans_prime" BOOLEAN NOT NULL DEFAULT false,
    "motif" VARCHAR(200) NOT NULL DEFAULT '',
    "embauche_le" TIMESTAMPTZ(6) NOT NULL,
    "corrige_le" TIMESTAMPTZ(6),

    CONSTRAINT "primes_recrutement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "primes_recrutement_employe_id_key" ON "primes_recrutement"("employe_id");
CREATE INDEX "primes_recrutement_semaine_idx" ON "primes_recrutement"("semaine");
