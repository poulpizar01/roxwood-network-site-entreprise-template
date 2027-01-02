// ENTREPRISE — salon Discord d'un dossier (demande, candidature…) : un salon s'ouvre dans la catégorie réglée dans Paramètres,
// avec exactement les droits de cette catégorie, plus la personne du dossier (son Discord est vérifié). Le dossier existe
// toujours, avec ou sans salon : un bot absent, une catégorie non réglée ou supprimée ne fait jamais échouer l'envoi.
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { appelBot, botDiscordConfigure, ErreurDiscord, ID_DISCORD, posterMessage } from '../socle/discord.js';
import { parametre } from './parametres.js';
import type { Encadre } from './salon-message.js';

type Overwrite = { id: string; type: number; allow: string; deny: string };
type SalonBrut = { id?: unknown; parent_id?: unknown; permission_overwrites?: { id?: unknown; type?: unknown; allow?: unknown; deny?: unknown }[] };

// droits de la catégorie recopiés tels quels ; la personne du dossier voit le salon même si la catégorie le lui refusait
export function construireOverwritesSalon(categorie: { id?: unknown; type?: unknown; allow?: unknown; deny?: unknown }[], discordId: string | null): Overwrite[] {
  const overwrites = categorie.filter(o => ID_DISCORD.test(String(o.id)))
    .map(o => ({ id: String(o.id), type: Number(o.type) === 1 ? 1 : 0, allow: String(o.allow ?? '0'), deny: String(o.deny ?? '0') }));
  if (!discordId) return overwrites;
  const vue = 1024n;   // VIEW_CHANNEL (1 << 10)
  const deja = overwrites.find(o => o.type === 1 && o.id === discordId);
  if (deja) { deja.allow = String(BigInt(deja.allow) | vue); deja.deny = String(BigInt(deja.deny) & ~vue); }
  else overwrites.push({ id: discordId, type: 1, allow: String(vue), deny: '0' });
  return overwrites;
}

// Les appels Discord (jusqu'à ~40 s si le bot rame) ne retardent jamais la réponse au visiteur : le dossier est déjà
// enregistré, le salon se crée après. Un échec (catégorie pleine : 50 salons au plus, droit manquant, bot hors ligne) est
// journalisé, et sa raison gardée sur le dossier (salonProbleme, tenterSalon) : la fiche et l'Accueil la montrent.
export function enArrierePlan(contexte: string, tache: () => Promise<unknown>): void {
  void tache().catch(e => console.error(`[${contexte}] salon ou message Discord en échec (le dossier existe quand même) : ${e instanceof ErreurDiscord ? e.message : e}`));
}

// pourquoi le salon d'un dossier n'est pas ouvert, en clair pour l'équipe ; erreur null : creerSalonDossier a renvoyé null
export function raisonSansSalon(cleCategorie: string, erreur: unknown = null): string {
  if (!botDiscordConfigure()) return 'Le bot Discord n’est pas relié au site.';
  if (!ID_DISCORD.test(parametre(cleCategorie))) return 'La catégorie de ces salons n’est pas réglée (Paramètres → Discord).';
  if (erreur === null) return 'La catégorie réglée n’existe plus sur Discord : choisissez-en une autre (Paramètres → Discord).';
  if (!(erreur instanceof ErreurDiscord)) return 'Une erreur est survenue sur le site.';
  return erreur.statut === 403 ? 'Il manque des droits au bot sur Discord : « Gérer les salons », « Gérer les rôles », et ceux que la catégorie accorde ou refuse.' : erreur.message;
}
// ouvre le salon d'un dossier sans jamais échouer : l'un des deux est rempli, à enregistrer sur le dossier
export async function tenterSalon(cleCategorie: string, ouvrir: () => Promise<string | null>): Promise<{ salon: string; probleme: null } | { salon: null; probleme: string }> {
  try {
    const salon = await ouvrir();
    return salon ? { salon, probleme: null } : { salon: null, probleme: raisonSansSalon(cleCategorie) };
  } catch (e) {
    console.error(`[${cleCategorie}] salon non ouvert : ${e instanceof ErreurDiscord ? e.message : e}`);
    return { salon: null, probleme: raisonSansSalon(cleCategorie, e) };
  }
}
// premier message d'un dossier, qui mentionne la personne : sans lui, Discord ne la prévient pas que le salon existe (ou
// qu'il ressert). Le salon est ouvert même si le message ne part pas. recap : encadré du dossier et rôle de l'équipe à notifier.
export async function accueillir(salon: string, discordId: string, texte: string, recap?: { encadre: Encadre; role: string | null }): Promise<void> {
  const content = `<@${discordId}> ${texte}${recap?.role ? `\n<@&${recap.role}>` : ''}`;
  const poster = (embeds?: Encadre[]) => posterMessage(salon, { content, ...(embeds && { embeds }) }, [discordId], undefined, recap?.role ? [recap.role] : []);
  try {
    await poster(recap && [recap.encadre]).catch(e => {
      // bot sans « Intégrer des liens » : Discord refuse l'encadré, le message part au moins sans lui
      if (!recap || !(e instanceof ErreurDiscord) || e.statut !== 403) throw e;
      console.error('[salon] encadré refusé par Discord : donnez au bot le droit « Intégrer des liens »');
      return poster();
    });
  }
  catch (e) { console.error(`[salon] message d’accueil en échec : ${e instanceof ErreurDiscord ? e.message : e}`); }
}

const SALONS_PAR_CATEGORIE = 50;   // limite de Discord
// null si le bot ou la catégorie (réglage `cleCategorie`) manque. salonExistant : salon d'un dossier précédent de la même
// personne, repris tel quel s'il existe encore sur Discord (une personne qui enchaîne les dossiers n'a qu'un salon).
// `reprendre` : cherche, parmi les salons du serveur, celui à utiliser plutôt que d'en créer un.
export async function creerSalonDossier(cleCategorie: string, nom: string, discordId: string | null, salonExistant: string | null = null, reprendre?: (salons: SalonBrut[]) => Promise<string | null>): Promise<string | null> {
  if (!botDiscordConfigure()) return null;
  if (salonExistant && ID_DISCORD.test(salonExistant)) {
    try { await appelBot('GET', `/channels/${salonExistant}`); return salonExistant; }
    catch (e) { if (!(e instanceof ErreurDiscord) || e.statut !== 404) throw e; }
  }
  const categorie = parametre(cleCategorie);
  if (!ID_DISCORD.test(categorie)) return null;
  const salons = await appelBot('GET', `/guilds/${config.discord.guildId}/channels`) as SalonBrut[] | null;
  const cat = (salons ?? []).find(c => String(c.id) === categorie);
  if (!cat) return null;   // catégorie supprimée sur Discord depuis le réglage
  const repris = await reprendre?.(salons ?? []);
  if (repris) return repris;
  if ((salons ?? []).filter(c => String(c.parent_id) === categorie).length >= SALONS_PAR_CATEGORIE) {
    throw new ErreurDiscord(400, 'La catégorie est pleine (50 salons au plus sur Discord) : supprimez d’anciens salons, ou choisissez une autre catégorie (Paramètres → Discord).');
  }
  const nomSalon = nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'dossier';
  const salon = await appelBot('POST', `/guilds/${config.discord.guildId}/channels`, {
    name: nomSalon, type: 0, parent_id: categorie,
    permission_overwrites: construireOverwritesSalon(Array.isArray(cat.permission_overwrites) ? cat.permission_overwrites : [], discordId),
  }) as { id?: unknown } | null;
  return salon && ID_DISCORD.test(String(salon.id)) ? String(salon.id) : null;
}

// Salon d'un client (demandes et commandes) : celui que le site a créé pour son identifiant Discord, repris s'il existe
// encore, recréé sinon (salons_clients). À défaut, celui de son groupe (entreprise, famille) : le seul salon client connu du
// site où l'équipe l'a ajouté en personne. Un accès par un rôle ne compte pas, un employé non plus (salonDuGroupe).
// Deux tâches de fond du même client (deux commandes, une demande) lisaient « pas de salon » en même temps et en
// créaient deux : on les met à la file par identifiant (la file survit à un échec, jamais bloquée par un rejet).
const filesSalon = new Map<string, Promise<unknown>>();
export function salonClient(discordId: string, pseudo: string): Promise<string | null> {
  const suite = (filesSalon.get(discordId) ?? Promise.resolve()).catch(() => {}).then(() => salonClientUnique(discordId, pseudo));
  const fin = suite.catch(() => {});
  filesSalon.set(discordId, fin);
  void fin.then(() => { if (filesSalon.get(discordId) === fin) filesSalon.delete(discordId); });
  return suite;
}
// un seul salon client où la personne a l'accès « voir » à son nom ; aucun ou plusieurs : null, on ne devine pas
export function salonPartage(salons: SalonBrut[], connus: ReadonlySet<string>, discordId: string): string | null {
  const trouves = salons.filter(c => connus.has(String(c.id)) && (c.permission_overwrites ?? []).some(o =>
    Number(o.type) === 1 && String(o.id) === discordId && /^\d+$/.test(String(o.allow)) && (BigInt(String(o.allow)) & 1024n) !== 0n));
  return trouves.length === 1 ? String(trouves[0].id) : null;
}
async function salonDuGroupe(salons: SalonBrut[], discordId: string): Promise<string | null> {
  const [fiche, compte, clients, demandes, contrats] = await Promise.all([
    prisma.employe.findFirst({ where: { discordId, statut: 'actif' }, select: { id: true } }),
    prisma.compte.findFirst({ where: { discordId, statut: 'valide' }, select: { id: true } }),
    prisma.salonClient.findMany({ select: { salonId: true } }),
    prisma.demande.findMany({ where: { salonDiscordId: { not: null } }, select: { salonDiscordId: true } }),
    prisma.contrat.findMany({ where: { partie: 'client', salonDiscordId: { not: null } }, select: { salonDiscordId: true } }),
  ]);
  if (fiche || compte) return null;   // ajouté aux salons des clients pour son travail : aucun n'est le sien
  return salonPartage(salons, new Set([...clients.map(c => c.salonId), ...[...demandes, ...contrats].map(d => d.salonDiscordId!)]), discordId);
}
async function salonClientUnique(discordId: string, pseudo: string): Promise<string | null> {
  const connu = await prisma.salonClient.findUnique({ where: { discordId } });
  const salon = await creerSalonDossier('demandes_categorie_discord', `client-${pseudo}`, discordId, connu?.salonId ?? null, salons => salonDuGroupe(salons, discordId));
  if (salon && salon !== connu?.salonId) await prisma.salonClient.upsert({ where: { discordId }, create: { discordId, salonId: salon }, update: { salonId: salon } });
  return salon;
}
