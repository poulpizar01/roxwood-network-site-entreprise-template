// ENTREPRISE — récapitulatif posté à l'ouverture du salon d'un dossier (demande, commande…) et rôle Discord de l'équipe
// qu'il notifie, choisi dans l'onglet Réglages de la page du dossier. Calculs purs (test salon-message), sauf rolesNotifiables.
import { config } from '../socle/config.js';
import { ID_DISCORD } from '../socle/discord.js';
import { rolesDiscord, rolesDiscordConfigures, RolesIndisponibles } from '../socle/roles-discord.js';
import { site } from '../socle/site.js';
import { Refus } from './refus.js';

// un texte saisi contenant une mention ou du Markdown s'affiche tel quel dans Discord
export const brut = (s: string) => s.replace(/[\\*_~`|>@#[\]()-]/g, c => `\\${c}`);
// un antislash resté seul en fin de coupe échapperait le « … »
const couper = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/\\+$/, '')}…`);

// limites de Discord : 4 096 caractères pour la description, 1 024 par champ, 6 000 en tout
const DESCRIPTION_MAX = 4096, CHAMP_MAX = 1024, TOTAL_MAX = 6000;
export type Encadre = { title: string; description?: string; color: number; fields: { name: string; value: string; inline: boolean }[]; footer: { text: string }; timestamp: string };
// lignes et champs : déjà passés par `brut` quand ils viennent d'une saisie (une mention voulue reste une mention). Un champ
// vide n'apparaît pas. texte : long, sous les champs, ou dans la description s'il n'y tient pas.
export function encadre(titre: string, reference: string, d: { lignes?: string[]; champs: [string, string | null | undefined][]; texte?: [string, string | null | undefined] }, date = new Date()): Encadre {
  const fields = d.champs.filter((c): c is [string, string] => !!c[1]).map(([name, value]) => ({ name, value: couper(value, CHAMP_MAX), inline: true }));
  const [nomTexte, texte] = d.texte ?? ['', ''];
  const long = (texte?.length ?? 0) > CHAMP_MAX;
  if (texte && !long) fields.push({ name: nomTexte, value: texte, inline: false });
  const e = { title: couper(`${titre} — ${reference}`, 256), color: parseInt(site.couleur.slice(1), 16), fields, footer: { text: `${reference} · ${site.nom}` }, timestamp: date.toISOString() };
  const reste = TOTAL_MAX - e.title.length - e.footer.text.length - fields.reduce((t, f) => t + f.name.length + f.value.length, 0);
  const description = couper([...(d.lignes ?? []).map(l => `• ${l}`), ...(long ? [`\n**${nomTexte}**\n${texte}`] : [])].join('\n').trim(), Math.min(DESCRIPTION_MAX, reste));
  return { ...e, ...(description && { description }) };
}

// réglage « rôle notifié » : vide = aucun
export function lireRole(v: unknown): string | null {
  const id = String(v ?? '').trim();
  if (!id) return null;
  if (!ID_DISCORD.test(id) || id === config.discord.guildId) throw new Refus('Rôle Discord invalide : choisissez-le dans la liste, ou collez son identifiant.');
  return id;
}
// rôles proposés par leur nom ; sans bot, ou si Discord ne répond pas, l'identifiant se saisit à la main
export async function rolesNotifiables(): Promise<{ configure: boolean; roles: { id: string; nom: string }[]; erreur?: string }> {
  if (!rolesDiscordConfigures()) return { configure: false, roles: [] };
  try { return { configure: true, roles: (await rolesDiscord()).map(({ id, nom }) => ({ id, nom })) }; }
  catch (e) { if (e instanceof RolesIndisponibles) return { configure: true, roles: [], erreur: e.message }; throw e; }
}
