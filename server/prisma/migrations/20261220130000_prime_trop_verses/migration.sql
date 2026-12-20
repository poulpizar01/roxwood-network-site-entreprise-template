-- Trop-versé de prime de recrutement : une trace datée par versement à récupérer, au lieu de la seule date de dernière correction.
ALTER TABLE "primes_recrutement" ADD COLUMN "trop_verses" JSONB NOT NULL DEFAULT '[]';

-- Corrections déjà enregistrées : ce qui était signalé le reste, dans la semaine (Paris) de la dernière correction.
UPDATE "primes_recrutement" AS p SET "trop_verses" = t.liste
FROM (
  SELECT r."id", jsonb_agg(jsonb_build_object(
    'recruteurId', CASE WHEN a.agent->>'employeId' ~ '^[0-9]{1,9}$' THEN (a.agent->>'employeId')::int END,
    'payee', to_char(d."semaine", 'YYYY-MM-DD'),
    'signalee', to_char(date_trunc('week', r."corrige_le" AT TIME ZONE 'Europe/Paris'), 'YYYY-MM-DD'))) AS liste
  FROM "primes_recrutement" r
  JOIN "compta_dot_declarations" d ON d."semaine" >= date_trunc('week', r."embauche_le" AT TIME ZONE 'Europe/Paris')::date
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(d."salaries"->'agents') = 'array' THEN d."salaries"->'agents' ELSE '[]'::jsonb END) AS a(agent)
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.agent->'recrutements') = 'array' THEN a.agent->'recrutements' ELSE '[]'::jsonb END) AS l(ligne)
  WHERE r."corrige_le" IS NOT NULL AND l.ligne->>'employeId' = r."employe_id"::text AND a.agent->>'employeId' ~ '^[0-9]{1,9}$' AND a.agent->>'employeId' IS DISTINCT FROM r."recruteur_id"::text
  GROUP BY r."id"
) AS t
WHERE p."id" = t."id";
