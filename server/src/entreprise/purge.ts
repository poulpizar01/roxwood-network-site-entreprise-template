// ENTREPRISE — durées de conservation de ce site (annoncées dans confidentialite.html), appliquées chaque jour.
// Les ventes ne sont jamais purgées : elles font l'historique des primes et de la paie. Les événements du bot et les
// sessions relèvent du socle (socle/purge.ts).
import { prisma } from '../socle/db.js';
import { purgerCandidatures } from './candidatures.js';
import { purgerContrats } from './contrats-travail.js';
import { purgerPiecesIdentite, purgerReponses } from './rh.js';
import { purgerStock } from './stock.js';
import { purgerTombolas } from './tombola.js';

const JOUR = 24 * 3600e3;
const ABSENCES_REFUSEES_JOURS = 30, DEVIS_CLOS_JOURS = 30;
const AGENDA_JOURS = 365, CANDIDATURES_JOURS = 365, SERVICES_JOURS = 365, DEMANDES_JOURS = 365, AVIS_REFUSES_JOURS = 365, RELEVES_GARDES = 20;

// devis refusés (pseudo Discord de qui a refusé compris) ou expirés : 30 jours après le refus ou la date de validité. Un devis
// accepté est devenu une facture (nature « facture »), jamais touché ici, ou une commande : il reste alors nature « devis »,
// statut COMMANDE, lié à elle, et ne part qu'avec elle (purgerCommandes). Ne viser ici que REFUSE et EN_ATTENTE. Un devis en
// attente sans date n'expire pas, il reste.
export async function purgerDevis(): Promise<number> {
  const avant = new Date(Date.now() - DEVIS_CLOS_JOURS * JOUR);
  const { count } = await prisma.facture.deleteMany({ where: { nature: 'devis', OR: [
    { statutPaiement: 'REFUSE', devisRefuseLe: { lt: avant } },
    { statutPaiement: 'EN_ATTENTE', dateEcheance: { lt: avant } },
  ] } });
  return count;
}

// ses devis (factures) survivent à la demande, détachés d'elle, comme à `supprimerDemande` (demandes.ts)
async function purgerDemandes(limite: Date): Promise<{ count: number }> {
  return prisma.$transaction(async tx => {
    const ids = (await tx.demande.findMany({ where: { statut: { in: ['traitee', 'refusee'] }, creeLe: { lt: limite } }, select: { id: true } })).map(d => d.id);
    await tx.facture.updateMany({ where: { demandeId: { in: ids } }, data: { demandeId: null } });
    return tx.demande.deleteMany({ where: { id: { in: ids } } });
  });
}

// commandes terminées ou annulées envoyées avant `limite` ; leurs factures restent (comptabilité). Le devis dont une commande est
// née (nom et identité Discord du client, copie signée) part avec elle, comme tout devis « COMMANDE » resté sans commande.
export async function purgerCommandes(limite: Date): Promise<{ count: number; devis: number }> {
  return prisma.$transaction(async tx => {
    const { count } = await tx.commande.deleteMany({ where: { statut: { in: ['terminee', 'annulee'] }, creeLe: { lt: limite } } });
    const devis = await tx.$executeRaw`DELETE FROM factures f WHERE f.nature = 'devis' AND f.statut_paiement = 'COMMANDE'
      AND NOT EXISTS (SELECT 1 FROM commandes c WHERE c.devis_id = f.id)`;
    return { count, devis };
  });
}

// une étape en échec ne bloque pas les suivantes (ni celles de demain : elle serait retentée chaque jour sans que rien d'autre ne soit purgé)
async function etape<T>(nom: string, repli: T, f: () => Promise<T>): Promise<T> {
  try { return await f(); } catch (e) { console.error('[purge]', nom, e); return repli; }
}

async function purger(): Promise<void> {
  await etape('réponses', undefined, async () => { await purgerReponses(); });
  const pieces = await etape('pièces d’identité', 0, purgerPiecesIdentite);
  const contratsTravail = await etape('contrats de travail', 0, purgerContrats);
  const devis = await etape('devis', 0, purgerDevis);
  const recrutement = await etape('candidatures', { pieces: 0, candidatures: 0 }, purgerCandidatures);   // candidatures du site : 90 jours, pièces comprises
  const tombolas = await etape('tombolas', 0, purgerTombolas);   // un an après le tirage, ou après la date prévue si jamais tirée (tombola.ts)
  const stock = await etape('stock', 0, () => purgerStock());   // mouvements remplacés par un inventaire plus récent : un an ; aucune quantité ne change
  const avant = (jours: number) => new Date(Date.now() - jours * JOUR);
  const [agenda, absencesRefusees, candidatures, services, demandes, commandes, avisRefuses, salons] = await Promise.all([
    prisma.evenementAgenda.deleteMany({ where: { jour: { lt: avant(AGENDA_JOURS) } } }),
    // une absence refusée reste un mois, pour que son auteur la voie, puis disparaît (agenda-regles.ts, routes/agenda.ts)
    prisma.evenementAgenda.deleteMany({ where: { statutAbsence: 'refuse', absenceDecideLe: { lt: avant(ABSENCES_REFUSEES_JOURS) } } }),
    // arrivées du bot : confidentialite.html promet un an, y compris pour celle restée en suspens sans être retraitée
    prisma.arriveeBot.deleteMany({ where: { recuLe: { lt: avant(CANDIDATURES_JOURS) } } }),
    // services terminés (un service en cours reste)
    prisma.service.deleteMany({ where: { fin: { lt: avant(SERVICES_JOURS) } } }),
    // demandes traitées ou refusées : un an après leur réception (confidentialite.html) ; une demande ouverte reste
    purgerDemandes(avant(DEMANDES_JOURS)),
    // commandes terminées ou annulées : un an après leur envoi (confidentialite.html), leur devis d'origine avec elles
    purgerCommandes(avant(DEMANDES_JOURS)),
    // avis refusés (jamais publiés : pseudo et ID Discord de leur auteur) : un an après leur dépôt (confidentialite.html)
    prisma.avis.deleteMany({ where: { statut: 'refuse', creeLe: { lt: avant(AVIS_REFUSES_JOURS) } } }),
    // salon Discord d'un client (son ID Discord y est gardé) : effacé quand plus aucune commande, demande ni contrat ne s'y rapporte
    // et qu'il n'a pas servi depuis un an ; un nouveau salon sera ouvert à sa prochaine commande ou demande
    prisma.$executeRaw`DELETE FROM salons_clients s WHERE s.maj_le < ${avant(DEMANDES_JOURS)}
      AND NOT EXISTS (SELECT 1 FROM commandes c WHERE c.discord_id = s.discord_id)
      AND NOT EXISTS (SELECT 1 FROM demandes d WHERE d.discord_id = s.discord_id)
      AND NOT EXISTS (SELECT 1 FROM contrats k WHERE k.salon_discord_id = s.salon_id)`,
  ]);
  // relevés Tablettes : chaque retrait d'une ligne en enregistre une nouvelle copie ; seuls les plus récents servent.
  // Un relevé d'une semaine pas encore verrouillée se lit encore : seuls ceux des semaines verrouillées (figées dans
  // leur déclaration) hors des plus récents sont effacés.
  const gardes = await prisma.importCompta.findMany({ where: { type: 'tablettes' }, orderBy: [{ importeLe: 'desc' }, { id: 'desc' }], take: RELEVES_GARDES, select: { id: true } });
  const verrouillees = (await prisma.declarationDot.findMany({ select: { semaine: true } })).map(d => d.semaine);
  const releves = gardes.length < RELEVES_GARDES ? { count: 0 } : await prisma.importCompta.deleteMany({ where: { type: 'tablettes', id: { notIn: gardes.map(g => g.id) }, semaine: { in: verrouillees } } });
  const effaces = { contratsTravail, tombolas, stock, devis: devis + commandes.devis, pieces, piecesCandidatures: recrutement.pieces, candidaturesSite: recrutement.candidatures, agenda: agenda.count, absencesRefusees: absencesRefusees.count, candidatures: candidatures.count, services: services.count, demandes: demandes.count, commandes: commandes.count, avisRefuses: avisRefuses.count, salons, releves: releves.count };
  if (Object.values(effaces).some(Boolean)) console.log('[purge] effacés :', JSON.stringify(effaces));
}

// au démarrage puis une fois par jour ; unref : ce minuteur ne retient pas l'arrêt du serveur
export function planifierPurge(): void {
  const run = () => purger().catch(e => console.error('[purge]', e));
  run();
  setInterval(run, JOUR).unref();
}
