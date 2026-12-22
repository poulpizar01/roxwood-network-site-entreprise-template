// SOCLE — connexion Discord (OAuth2), connexion de dev locale et déconnexion.
import { Router, type Request, type Response } from 'express';
import { newRelayAttempt, oauthTtlMs, readRelayAttempt, readRelayCookie, redeemRelayTicket, registerRelayAttempt, relayCookie, relayHeaders, sealRelayAttempt } from '../discord-oauth-relay.js';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { tousLesGrades } from '../droits.js';
import { gradeALaConnexion } from '../grade-connexion.js';
import { gradesImposes } from '../grades-imposes.js';
import { arrivee, cheminSur, noncesFolkos } from '../folkos-sso.js';

const DISCORD_API = 'https://discord.com/api/v10';
const RELAY_COOKIE = '__Host-fbfa-oauth-connexion';
const SCOPES = 'identify guilds.members.read';
// pages où mènent la connexion (noms imposés aux sites : voir CLAUDE.md)
export const PAGE_ACCUEIL = '/gestion/accueil.html', PAGE_ATTENTE = '/gestion/attente.html', PAGE_CONNEXION = '/gestion/';

type DiscordUser = { id: string; username: string; global_name: string | null; avatar: string | null };
type GuildMember = { nick: string | null; roles: string[] };

export const auth = Router();

// chemin du site seulement (ni //autre.site, ni /\autre.site) : utilisé par ?next= (reconfirmation Discord récente
// depuis un tiroir, connexion IG) pour ne jamais rediriger ailleurs que sur ce site
const CHEMIN_SUR = /^\/(?![/\\])[^\s\\]*$/;

// nouvelle session à chaque connexion (évite la fixation de session), puis rattachement du compte
// connecteLe : heure de la connexion Discord qui a ouvert la session ; 0 pour la connexion IG, qui n'en est pas une :
// elle ne vaut jamais reconfirmation « récente » (webhooks-abonnements.ts)
const ouvrirSession = (req: Request, compteId: number, connecteLe = Date.now()) => new Promise<void>((ok, ko) =>
  req.session.regenerate(err => { if (err) ko(err); else { req.session.compteId = compteId; req.session.connecteLe = connecteLe; ok(); } }));

// Connexion de dev : seulement pour une requête arrivée directement sur la machine (adresse localhost, sans passer par
// un proxy). Derrière nginx, le Host est le domaine et nginx ajoute X-Forwarded-For : refusée même si DEV_LOGIN était
// activé par erreur en production.
const requeteLocale = (req: Request) =>
  /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'];

auth.get('/auth/discord', async (req, res) => {
  // ?next= : retour après connexion (reconfirmation Discord récente depuis un tiroir, ex. gestion/webhooks.html)
  const next = typeof req.query.next === 'string' && CHEMIN_SUR.test(req.query.next) ? req.query.next : undefined;
  if (config.devLogin) {
    if (!requeteLocale(req)) { res.status(403).send('Connexion de dev réservée à la machine locale.'); return; }
    // dev : ?compte=<ID Discord> ouvre la session d'un compte existant, pour essayer chaque niveau d'accès
    const autre = typeof req.query.compte === 'string' ? await prisma.compte.findUnique({ where: { discordId: req.query.compte } }) : null;
    if (autre) {
      await ouvrirSession(req, autre.id);
      res.redirect(autre.statut === 'valide' ? (next || PAGE_ACCUEIL) : PAGE_ATTENTE);
      return;
    }
    const c = await prisma.compte.upsert({
      where: { discordId: config.devDiscordId },
      create: { discordId: config.devDiscordId, pseudo: 'dev', nom: 'Dev local', proprietaire: true, statut: 'valide', valideLe: new Date(), connecteLe: new Date() },
      update: { proprietaire: true, connecteLe: new Date() },
    });
    await ouvrirSession(req, c.id);
    res.redirect(next || PAGE_ACCUEIL);
    return;
  }
  const relay = config.discord.relay;
  res.set(relayHeaders);
  if (!relay) { res.redirect(`${PAGE_CONNEXION}?erreur=oauth`); return; }
  try {
    const attempt = newRelayAttempt(next && next.length <= 512 ? next : '');
    const params = await registerRelayAttempt(relay, 'connexion', attempt);
    const url = new URL(`${DISCORD_API}/oauth2/authorize`);
    url.search = new URLSearchParams({ client_id: config.discord.clientId, response_type: 'code', scope: SCOPES, prompt: 'none', ...params }).toString();
    res.cookie(RELAY_COOKIE, sealRelayAttempt(relay, 'connexion', attempt), { ...relayCookie, maxAge: oauthTtlMs });
    res.redirect(url.toString());
  } catch {
    res.redirect(`${PAGE_CONNEXION}?erreur=oauth`);
  }
});

auth.get('/auth/discord/retour',
  async (req, res) => {
    res.set(relayHeaders);
    if (req.method !== 'GET') { res.status(405).end(); return; }
    const relay = config.discord.relay;
    const raw = readRelayCookie(req.headers.cookie, RELAY_COOKIE);
    if (raw) res.clearCookie(RELAY_COOKIE, relayCookie);
    const attempt = relay && readRelayAttempt(relay, 'connexion', raw);
    if (!relay || !attempt) { res.redirect(`${PAGE_CONNEXION}?erreur=oauth`); return; }
    try {
      const result = await redeemRelayTicket(relay, 'connexion', attempt, req.query.ticket);
      if (!result || !('code' in result)) { res.redirect(`${PAGE_CONNEXION}?erreur=oauth`); return; }
      await terminerConnexion(req, res, result.code, result.redirectUri, result.verifier, CHEMIN_SUR.test(attempt.context) ? attempt.context : undefined);
    } catch {
      res.redirect(`${PAGE_CONNEXION}?erreur=oauth`);
    }
  },
);

async function terminerConnexion(req: Request, res: Response, code: string, redirectUri: string, verifier: string, next?: string) {
  try {
    // 1. code → jeton (10 s au plus par appel : un Discord qui ne répond pas ne laisse pas la connexion pendue)
    const delai = () => AbortSignal.timeout(10000);
    const tokenRes = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.discord.clientId, client_secret: config.discord.clientSecret, grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }),
      signal: delai(),
    });
    if (!tokenRes.ok) { res.redirect(`${PAGE_CONNEXION}?erreur=jeton`); return; }
    const { access_token } = await tokenRes.json() as { access_token: string };
    const discord = (path: string) => fetch(`${DISCORD_API}${path}`, { headers: { Authorization: `Bearer ${access_token}` }, signal: delai() });

    // 2. identité, toujours nécessaire (ID Discord). Une réponse en erreur de Discord (limite, panne) interrompt la
    // connexion sans toucher au compte : la lire comme « pas membre » retirerait ses droits à quelqu'un qui les a.
    const userRes = await discord('/users/@me');
    if (!userRes.ok) { res.redirect(`${PAGE_CONNEXION}?erreur=discord`); return; }
    const user = await userRes.json() as DiscordUser;
    // super-admin : ID Discord déclaré dans SUPER_ADMIN_DISCORD_IDS (.env), tous les droits, sans devoir appartenir au
    // serveur Discord de l'entreprise ; être propriétaire du serveur Discord ne donne aucun droit.
    const proprietaire = config.superAdmins.includes(user.id);
    // membre du serveur (+ rôles), sauf pour un super-admin qui se connecte directement
    let guildMember: GuildMember = { nick: null, roles: [] };
    if (!proprietaire) {
      const memberRes = await discord(`/users/@me/guilds/${config.discord.guildId}/member`);
      if (memberRes.status === 404) { res.redirect(`${PAGE_CONNEXION}?erreur=pas-membre`); return; }
      if (!memberRes.ok) { res.redirect(`${PAGE_CONNEXION}?erreur=discord`); return; }
      guildMember = await memberRes.json() as GuildMember;
      if (!Array.isArray(guildMember.roles)) { res.redirect(`${PAGE_CONNEXION}?erreur=discord`); return; }
    }
    // rôles gardés sur le compte (req.compte.rolesDiscord) : l'entreprise peut s'en servir (visibilité selon le rôle…).
    // Photo de la dernière connexion Discord, pas de l'instant : un rôle retiré sur Discord compte jusqu'à la suivante.
    const rolesDiscord = [...new Set(guildMember.roles.map(String).filter(r => /^\d{15,21}$/.test(r)))].slice(0, 250);

    // 3. grade : règles dans grade-connexion.ts (rôle Discord porté, grade attribué à la main, ancien super-admin)
    const existant = await prisma.compte.findUnique({ where: { discordId: user.id } });
    const { grade: gradeDiscord, parRole: gradeParRole } = gradeALaConnexion(tousLesGrades(), guildMember.roles, existant?.gradeCle, !!existant?.proprietaire && !proprietaire);
    // grade imposé par l'entreprise (fiche RH…) : il l'emporte ; il ne valide pas le compte à lui seul
    const grade = (await gradesImposes([user.id])).get(user.id)?.grade ?? gradeDiscord;

    // 4. statut : nouveau compte en attente de validation ; validé d'office pour le super-admin, et pour qui reçoit un
    // grade par son rôle Discord (l'entreprise l'a déjà reconnu sur Discord). Un compte refusé le reste.
    const valideOffice = proprietaire || (!!gradeParRole && grade === gradeParRole && existant?.statut !== 'refuse');
    const c = await prisma.compte.upsert({
      where: { discordId: user.id },
      create: {
        discordId: user.id, pseudo: user.username, avatar: user.avatar,
        nom: guildMember.nick || user.global_name || user.username,
        gradeCle: grade, proprietaire, rolesDiscord, quitteLe: null, connecteLe: new Date(),
        statut: valideOffice ? 'valide' : 'attente', valideLe: valideOffice ? new Date() : null,
      },
      update: {
        pseudo: user.username, avatar: user.avatar, proprietaire, rolesDiscord, quitteLe: null, gradeCle: grade, connecteLe: new Date(),
        ...(valideOffice && existant?.statut !== 'valide' && { statut: 'valide' as const, valideLe: new Date() }),
      },
    });

    await ouvrirSession(req, c.id);
    res.redirect(c.statut !== 'valide' ? PAGE_ATTENTE : (next || PAGE_ACCUEIL));
  } catch (e) {
    console.error(e);
    res.redirect(`${PAGE_CONNEXION}?erreur=serveur`);
  }
}

// « Se connecter IG » : SSO FolkOS (ordinateur en jeu), si configuré. Le broker de l'opérateur ouvre cette adresse avec
// ?folkos_ticket=… (usage unique) ; seule la réponse du validateur (/sso/verify) fait foi, jamais le ticket lui-même.
// Le compte est retrouvé par son ID Discord : il doit exister et être validé. La connexion IG ne revérifie ni
// l'appartenance au serveur Discord ni les rôles (FolkOS ne les connaît pas) : elle n'est acceptée qu'après une
// connexion Discord de moins de 30 jours, pour qu'un départ du serveur Discord finisse par couper aussi l'accès en jeu.
const DISCORD_RECENT_MS = 30 * 24 * 3600 * 1000;
auth.get('/auth/folkos', async (req, res) => {
  const sso = config.folkos.sso;
  // le jeu garde volontiers une vieille version de la page d'arrivée : jamais de cache, échecs compris (B8.7)
  res.set('Cache-Control', 'no-store, max-age=0');
  const echec = (code: string) => res.redirect(`${PAGE_CONNEXION}?erreur=folkos-${code}`);
  if (!sso) { echec('config'); return; }
  const ticket = req.query.folkos_ticket;
  if (typeof ticket !== 'string' || !ticket || ticket.length > 2048) { echec('ticket'); return; }
  let identite: { discord_id?: unknown } | undefined;
  try {
    // « nonces » : les cookies secrets posés par FolkOS avec le ticket, qui lient celui-ci au navigateur qui l'a reçu
    // (B8.5). Obligatoire : sans eux, le validateur refuse (nonce_required). Jamais journalisés ni renvoyés au navigateur.
    const r = await fetch(`${sso.base}/sso/verify`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: sso.clientId, client_secret: sso.clientSecret, token: ticket, nonces: noncesFolkos(req.headers.cookie, sso.clientId) }),
    });
    const data = await r.json().catch(() => null) as { valid?: unknown; identity?: { discord_id?: unknown }; nonce_check?: unknown } | null;
    // N'inscrire que les valeurs documentées, même si le validateur renvoie une réponse inattendue.
    const nonce = data?.nonce_check;
    const nonceCheck = nonce === 'ok' || nonce === 'absent' || nonce === 'mismatch' || nonce === 'unbound' ? nonce : 'indisponible';
    if (!r.ok || data?.valid !== true || !data.identity) {
      console.warn(`[FolkOS] ticket refusé (HTTP ${r.status}) · nonce_check: ${nonceCheck}`);
      echec('ticket'); return;
    }
    // Le mode démo valide aussi le ticket, même sans compte local correspondant.
    console.info(`[FolkOS] ticket vérifié · nonce_check: ${nonceCheck}`);
    identite = data.identity;
  } catch { echec('reseau'); return; }
  // jamais `sub` (sa forme change selon le chemin d'entrée) : l'ID Discord, en texte
  const discordId = identite.discord_id == null ? '' : String(identite.discord_id);
  if (!/^\d{5,32}$/.test(discordId)) { echec('inconnu'); return; }
  try {
    const c = await prisma.compte.findUnique({ where: { discordId } });
    if (!c) { echec('inconnu'); return; }
    // parti du serveur Discord depuis (vu par le bot, synchro-discord.ts) : refusé aussi, sans attendre les 30 jours
    if (!c.connecteLe || c.quitteLe || Date.now() - c.connecteLe.getTime() > DISCORD_RECENT_MS) { echec('discord'); return; }
    await ouvrirSession(req, c.id, 0);
    req.session.cookie.maxAge = Math.min(req.session.cookie.maxAge ?? Infinity, c.connecteLe.getTime() + DISCORD_RECENT_MS - Date.now());
    if (c.statut !== 'valide') { res.redirect(arrivee(PAGE_ATTENTE)); return; }
    res.redirect(arrivee(cheminSur(req.query.next, PAGE_ACCUEIL)));
  } catch (e) {
    console.error(e);
    echec('serveur');
  }
});

auth.post('/auth/logout', (req, res) => {
  // mêmes attributs qu'à la pose : dans l'iframe FolkOS, un effacement en SameSite=Lax serait ignoré
  req.session.destroy(() => res.clearCookie('site.sid', { httpOnly: true, ...config.cookie }).json({ ok: true }));
});
