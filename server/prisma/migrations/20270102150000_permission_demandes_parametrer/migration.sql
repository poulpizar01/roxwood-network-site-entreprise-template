-- « Régler les demandes » (onglet Réglages des Demandes) : aux grades qui règlent déjà le site et voient les demandes.
UPDATE "grades" SET "permissions" = array_append("permissions", 'demandes-parametrer')
  WHERE 'parametres' = ANY("permissions") AND 'demandes-voir' = ANY("permissions") AND NOT 'demandes-parametrer' = ANY("permissions");
