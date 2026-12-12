-- ID Unique et téléphone du participant saisi (tombola tout public)
ALTER TABLE "participants_tombola" ADD COLUMN "id_unique" VARCHAR(20) NOT NULL DEFAULT '',
  ADD COLUMN "telephone" VARCHAR(20) NOT NULL DEFAULT '';
