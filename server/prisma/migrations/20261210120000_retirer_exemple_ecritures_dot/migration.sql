-- Retire le jeu d'exemple de la migration exemple_ecritures_dot (dépenses et retraits fictifs d'octobre 2026) : une
-- installation neuve les aurait comptés dans la DOT et le graphique. Seules les lignes exactes de l'exemple, sans
-- auteur, sont visées : une vraie saisie porte toujours son compte.
DELETE FROM "compta_dot_ecritures"
WHERE "compte_id" IS NULL
  AND ("type", "date_ecriture", "justificatif", "montant") IN (
    ('depense', '06/10/2026', 'Essence des véhicules de service', 850),
    ('depense', '09/10/2026', 'Matériel et fournitures', 1200),
    ('depense', '12/10/2026', 'Entretien des locaux', 600),
    ('retrait', '13/10/2026', 'Retrait associé — Javier Silva', 4000),
    ('retrait', '13/10/2026', 'Retrait associé — Co-patron', 3000)
  );
