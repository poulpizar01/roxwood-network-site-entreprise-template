// ENTREPRISE — la semaine (calendrier de Paris) d'un instant est-elle verrouillée par la DOT ? Fichier à part, sans
// import de dot.ts : facture.ts et run.ts en ont besoin et dot.ts importe déjà facture.ts (dépendance circulaire).
import { prisma } from '../socle/db.js';
import { debutSemaineParis, jourDeSemaineParis, jourParis, versDate } from './texte.js';

export const semaineVerrouillee = async (instant: Date): Promise<boolean> =>
  !!(await prisma.declarationDot.findUnique({
    where: { semaine: versDate(jourDeSemaineParis(debutSemaineParis(jourParis(instant)))) }, select: { semaine: true },
  }));
