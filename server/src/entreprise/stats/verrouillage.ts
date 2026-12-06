// ENTREPRISE — calcul pur du rattrapage de verrouillage de la DOT (verrouillage-dot.ts) : les semaines terminées à
// figer, de la plus ancienne à la plus récente. Après la dernière semaine verrouillée : celles qui la suivent (une
// panne de plusieurs jours se rattrape). Sans aucune semaine verrouillée : la seule semaine précédente, jamais
// l'historique d'avant — un site qui n'a pas encore validé de déclaration ne se voit pas figer des mois de données.
import { parisVersDate } from '../agenda-regles.js';

const JOUR = 24 * 3600e3;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function semainesARattraper(courante: string, derniereVerrouillee: string | null, limite = 52): string[] {
  const fin = Date.parse(`${courante}T00:00:00Z`);
  if (!derniereVerrouillee) return [iso(fin - 7 * JOUR)];
  const semaines: string[] = [];
  for (let t = Date.parse(`${derniereVerrouillee}T00:00:00Z`) + 7 * JOUR; t < fin && semaines.length < limite; t += 7 * JOUR) semaines.push(iso(t));
  return semaines;
}

// Quand figer une semaine terminée (lundi AAAA-MM-JJ) sans validation à la main : jamais avant la clôture de 16 h (heure de
// Paris) du lundi suivant, qui ferme les services oubliés de cette semaine ; ensuite seulement quand plus aucun de ses
// services n'est ouvert (figé à 0 h, sa fin tomberait dans la semaine suivante) ; au plus tard mercredi 23 h 59, où l'on
// fige quand même (un service jamais fermé ne bloque pas la déclaration indéfiniment). Pure : testée.
export function decisionVerrouAuto(semaine: string, maintenant: Date, servicesOuverts: number): 'attendre' | 'verrouiller' {
  const lundi = Date.parse(`${semaine}T00:00:00Z`) + 7 * JOUR;
  if (maintenant < parisVersDate(iso(lundi), '16:00')) return 'attendre';
  if (maintenant >= parisVersDate(iso(lundi + 3 * JOUR), '00:00')) return 'verrouiller';
  return servicesOuverts > 0 ? 'attendre' : 'verrouiller';
}
