-- tirages annulés d’une tombola (preuve interne, jamais publique)
ALTER TABLE "tombolas" ADD COLUMN "tirages_annules" JSONB NOT NULL DEFAULT '[]';
