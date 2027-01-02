// ENTREPRISE — suivi du salon associé à un dossier (ici le contrat) : un envoi qui échoue parce que Discord ne connaît
// plus ce salon (statut 404 : supprimé, ou jamais valide) pose un repère affiché sur la fiche (salonIntrouvableLe) ; un
// envoi réussi, ou un nouveau salon enregistré à la main, l'efface. Les autres échecs (bot hors ligne, droit manquant,
// 429) sont transitoires : on ne les mémorise pas, pour ne pas alarmer sur un incident qui se résout seul.
import { prisma } from '../socle/db.js';
import { ErreurDiscord } from '../socle/discord.js';

export const salonIntrouvable = (e: unknown): boolean => e instanceof ErreurDiscord && e.statut === 404;

// bloc « À traiter » de l'Accueil (routes/accueil.ts) : les contrats dont le salon est introuvable
export async function nombreSalonsIntrouvables(): Promise<{ contrats: number }> {
  return { contrats: await prisma.contrat.count({ where: { salonIntrouvableLe: { not: null } } }) };
}

// dossiers encore ouverts dont le salon n'a pas pu s'ouvrir (salonProbleme, salon-dossier.ts) ; premier : celui que l'Accueil ouvre
type SansSalon = { nombre: number; premier: number | null };
const resume = (l: { id: number }[]): SansSalon => ({ nombre: l.length, premier: l[0]?.id ?? null });
const PROBLEME = { where: { salonProbleme: { not: null } }, orderBy: { id: 'asc' as const } };
export const demandesSansSalon = async (): Promise<SansSalon> =>
  resume(await prisma.demande.findMany({ ...PROBLEME, where: { ...PROBLEME.where, statut: { in: ['nouvelle', 'en_cours'] } }, select: { id: true } }));
export const candidaturesSansSalon = async (): Promise<SansSalon> =>
  resume(await prisma.candidature.findMany({ ...PROBLEME, where: { ...PROBLEME.where, statut: { in: ['recue', 'entretien'] } }, select: { id: true } }));
// le salon est celui du client : ouvert depuis par un autre de ses dossiers, il vaut pour toutes ses commandes
export async function commandesSansSalon(): Promise<SansSalon> {
  const commandes = await prisma.commande.findMany({ ...PROBLEME, where: { ...PROBLEME.where, statut: { in: ['recue', 'preparation', 'prete'] } }, select: { id: true, discordId: true } });
  const ouverts = new Set((await prisma.salonClient.findMany({ where: { discordId: { in: commandes.flatMap(c => c.discordId ?? []) } }, select: { discordId: true } })).map(s => s.discordId));
  return resume(commandes.filter(c => !ouverts.has(c.discordId!)));
}
