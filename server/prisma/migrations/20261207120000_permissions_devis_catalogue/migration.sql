-- Devis et catalogue ont leurs propres permissions (ils relevaient de « factures ») : aucun grade ne perd un accès.
-- qui consultait les factures consultait aussi les devis
UPDATE "grades" SET "permissions" = array_append("permissions", 'devis-voir')
  WHERE 'factures-voir' = ANY("permissions") AND NOT 'devis-voir' = ANY("permissions");
-- qui gérait les factures gérait aussi les devis et le catalogue
UPDATE "grades" SET "permissions" = array_append("permissions", 'devis')
  WHERE 'factures' = ANY("permissions") AND NOT 'devis' = ANY("permissions");
UPDATE "grades" SET "permissions" = array_append("permissions", 'devis-voir')
  WHERE 'devis' = ANY("permissions") AND NOT 'devis-voir' = ANY("permissions");
UPDATE "grades" SET "permissions" = array_append("permissions", 'catalogue')
  WHERE 'factures' = ANY("permissions") AND NOT 'catalogue' = ANY("permissions");
