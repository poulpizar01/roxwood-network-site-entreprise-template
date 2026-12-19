-- L'accès client des contrats quitte Paramètres pour Contrats → Réglages, avec sa permission : la reçoivent les grades
-- qui pouvaient le régler (« parametres ») et voient déjà les contrats. La migration n'ouvre les contrats à personne.
UPDATE "grades" SET "permissions" = array_append("permissions", 'contrats-parametrer')
  WHERE 'parametres' = ANY("permissions") AND 'contrats-voir' = ANY("permissions") AND NOT 'contrats-parametrer' = ANY("permissions");
