-- demande envoyée depuis une annonce : son titre est gardé, la demande se lit encore si l’annonce est supprimée
ALTER TABLE "demandes" ADD COLUMN     "annonce_id" INTEGER,
ADD COLUMN     "annonce_titre" VARCHAR(90);
