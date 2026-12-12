-- CreateTable
CREATE TABLE "tombolas" (
    "id" SERIAL NOT NULL,
    "nom" VARCHAR(60) NOT NULL,
    "publique" BOOLEAN NOT NULL,
    "date_tirage" DATE NOT NULL,
    "lots" JSONB NOT NULL,
    "prix" INTEGER,
    "nb_tickets" INTEGER,
    "max_par_personne" INTEGER,
    "semaine" DATE,
    "palier_run" INTEGER,
    "palier_facture" INTEGER,
    "tiree_le" TIMESTAMPTZ(6),
    "resultat" JSONB,
    "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tombolas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participants_tombola" (
    "id" SERIAL NOT NULL,
    "tombola_id" INTEGER NOT NULL,
    "cle" VARCHAR(80) NOT NULL,
    "nom" VARCHAR(80) NOT NULL,
    "tickets" INTEGER NOT NULL,
    "compte_id" INTEGER,
    "saisi_par" VARCHAR(130) NOT NULL DEFAULT '',
    "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "participants_tombola_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "participants_tombola_tombola_id_cle_key" ON "participants_tombola"("tombola_id", "cle");

-- AddForeignKey
ALTER TABLE "participants_tombola" ADD CONSTRAINT "participants_tombola_tombola_id_fkey" FOREIGN KEY ("tombola_id") REFERENCES "tombolas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
