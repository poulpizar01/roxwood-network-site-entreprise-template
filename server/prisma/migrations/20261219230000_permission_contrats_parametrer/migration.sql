-- L'accès client des contrats quitte Paramètres pour Contrats → Réglages, avec sa permission : les grades qui
-- pouvaient le régler (« parametres ») la reçoivent, avec la consultation des contrats qu'elle suppose.
UPDATE "grades" SET "permissions" = array_append("permissions", 'contrats-voir')
  WHERE 'parametres' = ANY("permissions") AND NOT 'contrats-voir' = ANY("permissions");
UPDATE "grades" SET "permissions" = array_append("permissions", 'contrats-parametrer')
  WHERE 'parametres' = ANY("permissions") AND NOT 'contrats-parametrer' = ANY("permissions");
