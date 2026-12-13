-- CreateTable
CREATE TABLE "documents_contrat" (
    "id" SERIAL NOT NULL,
    "employe_id" INTEGER NOT NULL,
    "type" VARCHAR(8) NOT NULL,
    "numero" INTEGER NOT NULL DEFAULT 0,
    "statut" VARCHAR(9) NOT NULL DEFAULT 'brouillon',
    "valeurs" JSONB NOT NULL,
    "grades" JSONB NOT NULL,
    "piece_cle" VARCHAR(200),
    "piece_url" VARCHAR(512),
    "piece_cle_mini" VARCHAR(200),
    "piece_url_mini" VARCHAR(512),
    "jeton" VARCHAR(48),
    "expire_le" TIMESTAMPTZ(6),
    "envoye_le" TIMESTAMPTZ(6),
    "compte_id" INTEGER,
    "signe_le" TIMESTAMPTZ(6),
    "signataire_discord_id" VARCHAR(22),
    "signataire_pseudo" VARCHAR(100),
    "vu_le" TIMESTAMPTZ(6),
    "grade_decide_le" TIMESTAMPTZ(6),
    "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "maj_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "documents_contrat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "documents_contrat_jeton_key" ON "documents_contrat"("jeton");

-- CreateIndex
CREATE INDEX "documents_contrat_employe_id_idx" ON "documents_contrat"("employe_id");

-- AddForeignKey
ALTER TABLE "documents_contrat" ADD CONSTRAINT "documents_contrat_employe_id_fkey" FOREIGN KEY ("employe_id") REFERENCES "employes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

