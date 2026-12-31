-- CreateTable
CREATE TABLE "rubriques_annonces" (
    "id" SERIAL NOT NULL,
    "nom" VARCHAR(40) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "rubriques_annonces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "details_annonces" (
    "id" SERIAL NOT NULL,
    "nom" VARCHAR(40) NOT NULL,
    "type" VARCHAR(6) NOT NULL,
    "unite" VARCHAR(20) NOT NULL DEFAULT '',
    "choix" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rubrique_ids" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "sur_vignette" BOOLEAN NOT NULL DEFAULT false,
    "dans_filtres" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,

    CONSTRAINT "details_annonces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "annonces" (
    "id" SERIAL NOT NULL,
    "titre" VARCHAR(90) NOT NULL,
    "texte" VARCHAR(3000) NOT NULL DEFAULT '',
    "rubrique_id" INTEGER,
    "offre" VARCHAR(8) NOT NULL DEFAULT 'vente',
    "prix_vente" INTEGER,
    "prix_loyer" INTEGER,
    "periode" VARCHAR(7) NOT NULL DEFAULT 'semaine',
    "reservee" BOOLEAN NOT NULL DEFAULT false,
    "masquee" BOOLEAN NOT NULL DEFAULT false,
    "a_la_une" BOOLEAN NOT NULL DEFAULT false,
    "valeurs" JSONB NOT NULL DEFAULT '{}',
    "decorateur_id" INTEGER,
    "cree_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "maj_le" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "annonces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "photos_annonces" (
    "id" SERIAL NOT NULL,
    "annonce_id" INTEGER NOT NULL,
    "cle" VARCHAR(200) NOT NULL,
    "url" VARCHAR(512) NOT NULL,
    "cle_mini" VARCHAR(200) NOT NULL,
    "url_mini" VARCHAR(512) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "photos_annonces_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "annonces_rubrique_id_idx" ON "annonces"("rubrique_id");

-- CreateIndex
CREATE INDEX "photos_annonces_annonce_id_idx" ON "photos_annonces"("annonce_id");

-- AddForeignKey
ALTER TABLE "annonces" ADD CONSTRAINT "annonces_rubrique_id_fkey" FOREIGN KEY ("rubrique_id") REFERENCES "rubriques_annonces"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "photos_annonces" ADD CONSTRAINT "photos_annonces_annonce_id_fkey" FOREIGN KEY ("annonce_id") REFERENCES "annonces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
