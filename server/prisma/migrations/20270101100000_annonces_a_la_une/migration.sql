-- une annonce à la une par rubrique : la dernière choisie passe en grand quand aucune rubrique n'est filtrée
ALTER TABLE "annonces" ADD COLUMN "a_la_une_le" TIMESTAMPTZ(6);
UPDATE "annonces" SET "a_la_une_le" = CURRENT_TIMESTAMP WHERE "a_la_une";
