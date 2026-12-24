-- CreateTable
CREATE TABLE "stock_coffres" (
    "id" SERIAL NOT NULL,
    "numero" VARCHAR(40),
    "position" VARCHAR(80),
    "salon_id" VARCHAR(22),
    "nom" VARCHAR(40) NOT NULL DEFAULT '',
    "reserve" BOOLEAN NOT NULL DEFAULT false,
    "grades" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "derniere_suite" INTEGER,
    "dernier_le" TIMESTAMPTZ(3),
    "cree_le" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_coffres_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_objets" (
    "id" SERIAL NOT NULL,
    "cle_nom" VARCHAR(120) NOT NULL,
    "nom" VARCHAR(60) NOT NULL,
    "a_verifier" BOOLEAN NOT NULL DEFAULT true,
    "groupe_id" INTEGER,
    "cree_le" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_objets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_mouvements" (
    "id" SERIAL NOT NULL,
    "coffre_id" INTEGER,
    "objet_id" INTEGER,
    "sens" VARCHAR(10) NOT NULL,
    "quantite" BIGINT NOT NULL DEFAULT 0,
    "date" TIMESTAMPTZ(3) NOT NULL,
    "recu_le" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "message_id" VARCHAR(22),
    "embed_index" INTEGER,
    "serie" VARCHAR(40),
    "personne" VARCHAR(80) NOT NULL DEFAULT '',
    "discord_id" VARCHAR(22),
    "texte" VARCHAR(500) NOT NULL DEFAULT '',
    "inventaire_cle" VARCHAR(36),
    "interne" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "stock_mouvements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_trous" (
    "id" SERIAL NOT NULL,
    "coffre_id" INTEGER NOT NULL,
    "cause" VARCHAR(10) NOT NULL,
    "suite_de" INTEGER NOT NULL,
    "suite_a" INTEGER NOT NULL,
    "apres_le" TIMESTAMPTZ(3) NOT NULL,
    "avant_le" TIMESTAMPTZ(3) NOT NULL,
    "detecte_le" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "regle_le" TIMESTAMPTZ(3),

    CONSTRAINT "stock_trous_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_coffres_numero_key" ON "stock_coffres"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "stock_coffres_position_key" ON "stock_coffres"("position");

-- CreateIndex
CREATE UNIQUE INDEX "stock_coffres_salon_id_key" ON "stock_coffres"("salon_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_objets_cle_nom_key" ON "stock_objets"("cle_nom");

-- CreateIndex
CREATE INDEX "stock_objets_groupe_id_idx" ON "stock_objets"("groupe_id");

-- CreateIndex
CREATE INDEX "stock_mouvements_coffre_id_objet_id_date_idx" ON "stock_mouvements"("coffre_id", "objet_id", "date");

-- CreateIndex
CREATE INDEX "stock_mouvements_date_idx" ON "stock_mouvements"("date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_mouvements_message_id_embed_index_key" ON "stock_mouvements"("message_id", "embed_index");

-- CreateIndex
CREATE UNIQUE INDEX "stock_mouvements_inventaire_cle_objet_id_key" ON "stock_mouvements"("inventaire_cle", "objet_id");

-- CreateIndex
CREATE INDEX "stock_trous_coffre_id_idx" ON "stock_trous"("coffre_id");

-- AddForeignKey
ALTER TABLE "stock_objets" ADD CONSTRAINT "stock_objets_groupe_id_fkey" FOREIGN KEY ("groupe_id") REFERENCES "stock_objets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_mouvements" ADD CONSTRAINT "stock_mouvements_coffre_id_fkey" FOREIGN KEY ("coffre_id") REFERENCES "stock_coffres"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_mouvements" ADD CONSTRAINT "stock_mouvements_objet_id_fkey" FOREIGN KEY ("objet_id") REFERENCES "stock_objets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_trous" ADD CONSTRAINT "stock_trous_coffre_id_fkey" FOREIGN KEY ("coffre_id") REFERENCES "stock_coffres"("id") ON DELETE CASCADE ON UPDATE CASCADE;
