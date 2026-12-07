// ENTREPRISE — la semaine (calendrier de Paris) d'un instant est-elle verrouillée par la DOT ? Fichier à part, sans
// import de dot.ts : facture.ts et run.ts en ont besoin et dot.ts importe déjà facture.ts (dépendance circulaire).
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { Refus } from './refus.js';
import { debutSemaineParis, jourDeSemaineParis, jourParis, versDate } from './texte.js';

export const semaineVerrouillee = async (instant: Date): Promise<boolean> =>
  !!(await prisma.declarationDot.findUnique({
    where: { semaine: versDate(jourDeSemaineParis(debutSemaineParis(jourParis(instant)))) }, select: { semaine: true },
  }));

// Verrou applicatif d'une semaine (lundi AAAA-MM-JJ) pour la durée de la transaction : le verrouillage de la DOT et les
// écritures qui touchent la semaine (mouvement, prime, relevé, vente, paiement du bot) se sérialisent ; chacune relit
// donc l'état « verrouillée » après avoir pris le verrou, jamais avant. Renvoie vrai si la semaine est déjà figée.
export async function verrouSemaine(tx: Prisma.TransactionClient, iso: string): Promise<boolean> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'dot:' + iso}))`;
  return !!(await tx.declarationDot.findUnique({ where: { semaine: versDate(iso) }, select: { semaine: true } }));
}
export const semaineDe = (instant: Date): string => jourDeSemaineParis(debutSemaineParis(jourParis(instant)));

// Écriture qui change les chiffres d'une ou plusieurs semaines (facture créée, supprimée, annulée, montant ou date changés) :
// verrou de chaque semaine pris dans l'ordre (jamais d'interblocage), refus si l'une est figée par la DOT. Pas pour un simple
// passage « en attente » / « payée » : il ne change aucun total (facturesComptees les compte pareil).
export async function exigerSemainesOuvertes(tx: Prisma.TransactionClient, instants: Date[], message = 'La déclaration de cette semaine est verrouillée : cette facture ne peut plus changer.'): Promise<void> {
  for (const s of [...new Set(instants.map(semaineDe))].sort()) if (await verrouSemaine(tx, s)) throw new Refus(message, 409);
}
