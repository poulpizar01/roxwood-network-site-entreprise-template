/* SOCLE — serveur du site : vitrine + gestion.
   Express + PostgreSQL (Prisma) + Discord OAuth2. Le socle (src/socle/) porte la sécurité, la connexion, les comptes,
   les grades, le stockage et les webhooks du bot ; l'entreprise (src/entreprise/) y branche ses routes et ses pages. */
import { join, posix } from 'node:path';
import express, { type ErrorRequestHandler } from 'express';
import session from 'express-session';
import connectPg from 'connect-pg-simple';
import { config } from './socle/config.js';
import { pool, prisma } from './socle/db.js';
import { chargerGrades, CLES_PERMISSIONS, peut } from './socle/droits.js';
import { ImageRefusee } from './socle/images.js';
import { planifierPurge } from './socle/purge.js';
import { planifierSynchroDiscord } from './socle/synchro-discord.js';
import { chargerReglages } from './socle/reglages.js';
import { storage } from './socle/storage.js';
import { limits } from './socle/limites.js';
import { cspNonce, securityHeaders } from './socle/security.js';
import { site, pages, renderFile, withNonce, empreinteCourante } from './socle/site.js';
import { auth, PAGE_ACCUEIL, PAGE_ATTENTE, PAGE_CONNEXION } from './socle/routes/auth.js';
import { comptes } from './socle/routes/comptes.js';
import { discordLeger } from './socle/routes/discord-leger.js';
import { grades } from './socle/routes/grades.js';
import { declarerParametres, parametres } from './socle/parametres.js';
import { webhooks } from './socle/routes/webhooks.js';
import { webhooksJournal } from './socle/routes/webhooks-journal.js';
import { webhooksAbonnements } from './socle/routes/webhooks-abonnements.js';
import { aide } from './socle/routes/aide.js';
import { imageLien } from './socle/routes/image-lien.js';
import { declarerNiveauPage } from './socle/aide.js';
import type { NiveauPage } from './socle/contrat.js';
import { entreprise } from './entreprise/index.js';
import { nouveauJetonCsrf, origineAcceptee } from './socle/csrf.js';

await Promise.all([chargerGrades(), chargerReglages()]);
// La liste de configuration fait foi, même si elle est vide. Un ancien propriétaire
// récupère ensuite les droits de ses rôles Discord ou de sa fiche, comme tout compte.
const gardes = [...config.superAdmins, ...(config.devLogin ? [config.devDiscordId] : [])];
const retires = await prisma.compte.updateMany({
  where: { proprietaire: true, discordId: { notIn: gardes } },
  data: { proprietaire: false, gradeCle: null },
});
if (retires.count) console.warn(`Super-admin : ${retires.count} compte(s) absent(s) de SUPER_ADMIN_DISCORD_IDS ne sont plus propriétaires.`);
declarerParametres(entreprise.parametres);   // avant demarrage(), qui peut lire un paramètre
planifierPurge();
planifierSynchroDiscord();
// une erreur de démarrage de l'entreprise (alignement des grades, tâche) ne doit pas faire boucler le conteneur : le site reste servi, l'erreur est dans les journaux
await Promise.resolve(entreprise.demarrage?.()).catch(e => console.error('[demarrage] entreprise :', e));

const app = express();
app.set('trust proxy', 1);                     // derrière nginx (adresse IP réelle pour les limites de requêtes)
app.disable('x-powered-by');                   // ne pas signaler Express, même sur les hôtes annexes (hors helmet)

// Hôtes annexes de l'entreprise (contrat.ts) : servis avant tout le reste, sans session ni en-têtes du site. Le nom
// vient de X-Forwarded-Host (nginx) : un hôte non déclaré suit le chemin ordinaire du site.
const hotes = new Map(Object.entries(entreprise.hotes ?? {}).map(([h, f]) => [h.toLowerCase(), f]));
for (const h of hotes.keys()) {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || h === new URL(config.baseUrl).hostname) throw new Error(`entreprise.hotes : nom d'hôte invalide « ${h} »`);
}
if (hotes.size) app.use((req, res, next) => { const f = hotes.get(req.hostname); if (f) return f(req, res, next); next(); });

app.use(cspNonce, securityHeaders);

// santé du site (contrôle Docker) : le serveur répond et la base aussi ; hors limites de requêtes et sans session
app.get('/healthz', async (_req, res) => {
  try { await pool.query('select 1'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
});

// webhooks du bot : avant le lecteur JSON (la signature porte sur le corps brut), sans session ni contrôle d'origine
app.use(webhooks);
app.use(express.json({ limit: '64kb' }));

// Session : seulement pour l'API, la connexion et les pages de gestion/ — jamais pour les fichiers du site (css, js,
// images), qui sans ça coûteraient chacun une lecture en base. disableTouch : pas d'écriture en base à chaque requête
// (la session expire à date fixe). 7 jours : la connexion Discord, qui revérifie l'appartenance au serveur, le grade
// et la propriété, a lieu au moins chaque semaine.
const sessions = session({
  store: new (connectPg(session))({ pool, tableName: 'session', disableTouch: true }),
  name: 'site.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, ...config.cookie, maxAge: 7 * 24 * 3600 * 1000 },
});
app.use(['/api', '/auth'], sessions);
// Réponses propres à un compte : jamais gardées par le navigateur, qui les laisserait lisibles sur un ordinateur
// partagé après la déconnexion
app.use(['/api', '/auth'], (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Requêtes qui modifient quelque chose : acceptées seulement depuis les pages du site. Le cookie SameSite=Lax arrête
// les autres sites, pas un voisin du même domaine (a.exemple.fr → b.exemple.fr), qui pourrait sinon agir au nom d'un
// compte ; avec FolkOS (cookie SameSite=None), ce contrôle est la seule barrière. Le navigateur joint toujours l'en-tête
// Origin à ces requêtes ; absent (curl, script), rien à craindre.
// En jeu, le navigateur de FiveM peut envoyer « Origin: null » : accepté seulement avec le jeton de la session (csrf.ts),
// et seulement quand l'ordinateur en jeu est configuré.
const origine = new URL(config.baseUrl).origin;
app.use(['/api', '/auth'], (req, res, next) => {
  if (origineAcceptee({
    methode: req.method, origineRecue: req.get('origin'), origineSite: origine,
    jetonSession: req.session?.csrf, jetonRecu: req.get('x-csrf-token'), jetonAutorise: !!config.folkos.hote,
  })) next();
  else res.status(403).json({ error: 'origine refusée' });
});
// jeton de la session pour socle.js (lu une fois par page, ajouté aux requêtes qui modifient quelque chose).
// Sans ordinateur en jeu (FOLKOS_HOTE), le jeton ne sert à rien (origineAcceptee ne l'accepte pas) : aucune session créée
// pour un visiteur anonyme.
app.use('/api', limits.api);
app.get('/api/csrf', (req, res) => {
  if (!config.folkos.hote) { res.status(404).json({ error: 'introuvable' }); return; }
  req.session.csrf ??= nouveauJetonCsrf();
  res.json({ csrf: req.session.csrf });
});

app.use('/auth', limits.auth);
// L'adresse fixe des abonnements doit précéder le journal et son paramètre :id.
app.use(auth, discordLeger, comptes, grades, parametres, webhooksAbonnements, webhooksJournal, aide, imageLien, ...entreprise.routes);
// adresse d'API inconnue : 404 en JSON (pas la page 404 du site)
app.use('/api', (_req, res) => { res.status(404).json({ error: 'introuvable' }); });

// ---------- site statique : uniquement ce qui est public ----------
// gestion/, socle/ et assets/, plus les fichiers de la racine du site (pages, css, js, robots.txt, sitemap.xml) ;
// jamais le reste du dépôt (code du serveur, compose.yaml, site.json, README…), quelle que soit l'écriture de l'adresse.
// Les pages (.html, .css, .txt, .xml) passent par site.ts, qui y insère l'identité du site (site.json).
// redirect: false — un dossier du dépôt (/server, /docs) répond 404 comme le reste, sans révéler qu'il existe
const statics: Parameters<typeof express.static>[1] = { index: false, dotfiles: 'ignore', redirect: false };
// feuille ou script appelé avec ?v=<empreinte> (posée par site.ts dans les pages) : l'adresse change avec le contenu,
// le navigateur le garde un an sans redemander ; sans ?v, toujours revalidé. Une autre empreinte (page d'avant une mise à
// jour) ou un fichier absent : revalidé aussi, sinon ce contenu serait gardé un an sous la mauvaise adresse
app.use((req, res, next) => {
  if (config.production && req.query.v !== undefined && /\.(js|css)$/.test(req.path)) {
    res.set('Cache-Control', empreinteCourante(req.path, req.query.v) ? 'public, max-age=31536000, immutable' : 'no-cache');
  }
  next();
});

// Pages de gestion/ : envoyées seulement à qui y a droit, selon les mêmes règles que l'API. Sinon la page n'est jamais
// envoyée : pas connecté → connexion ; compte pas encore validé → attente ; droits insuffisants → refuse.html (403).
// Niveaux : ceux du socle ci-dessous, puis ceux que déclare l'entreprise ; une page non déclarée exige un compte validé.
const NIVEAU_PAGE: Record<string, NiveauPage> = { parametres: 'parametres', webhooks: 'webhooks', ...entreprise.pages, index: 'public', refuse: 'public', attente: 'connecte', aide: 'connecte' };
for (const [page, niveau] of Object.entries(NIVEAU_PAGE)) {
  if (!['public', 'connecte', 'valide'].includes(niveau) && !niveau.split('|').every(c => CLES_PERMISSIONS.has(c))) throw new Error(`entreprise.pages : niveau inconnu « ${niveau} » pour la page ${page}`);
}
declarerNiveauPage(NIVEAU_PAGE, entreprise.pagesInactives);   // l'aide en ligne hérite du même niveau que la page qu'un article décrit
// La page est déduite du chemin tel que le serveur de fichiers le lira : décodé, normalisé, sans casse (compt%65s.html,
// //comptes.html, Comptes.html sur un disque Windows désignent tous comptes.html).
const pageDemandee = (chemin: string): string | null => {
  try { chemin = decodeURIComponent(chemin); } catch { return null; }
  const norme = posix.normalize(chemin);
  if (norme === '/' || norme === '.') return 'index';
  const nom = posix.basename(norme).toLowerCase();
  return /^[\w-]+(\.html)?$/.test(nom) ? nom.replace(/\.html$/, '') : null;
};
app.use('/gestion', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const page = pageDemandee(req.path);
  // une page HTML (pas un .css ni un .js) : niveau déclaré, ou compte validé par défaut
  if (page === null) return next();
  // jamais gardée : après déconnexion, « Précédent » ne doit pas restaurer une page personnelle (téléphone, RIB) depuis le cache
  res.set('Cache-Control', 'no-store');
  if (entreprise.pagesInactives?.includes(page)) return void res.status(404).type('html').send(withNonce(renderFile(join(config.root, '404.html')), res));
  const niveau = NIVEAU_PAGE[page] ?? 'valide';
  sessions(req, res, () => { accesPage(req, res, next, page, niveau).catch(next); });
});
async function accesPage(req: express.Request, res: express.Response, next: express.NextFunction, page: string, niveau: NiveauPage) {
  const c = req.session.compteId ? await prisma.compte.findUnique({ where: { id: req.session.compteId } }) : null;
  // session déjà ouverte : la page de connexion mène droit à l'accueil (ou à l'attente)
  if (page === 'index' && c) return res.redirect(c.statut === 'valide' ? PAGE_ACCUEIL : PAGE_ATTENTE);
  if (niveau === 'public') return next();
  if (!c) return res.redirect(PAGE_CONNEXION);
  if (niveau === 'connecte') return next();
  if (c.statut !== 'valide') return res.redirect(PAGE_ATTENTE);
  if (niveau === 'valide' || niveau.split('|').some(cle => peut(c, cle))) return next();
  res.status(403).type('html').send(withNonce(renderFile(join(config.root, 'gestion', 'refuse.html')), res));
}
app.use('/gestion', pages(join(config.root, 'gestion')), express.static(join(config.root, 'gestion'), statics));
app.use('/socle', express.static(join(config.root, 'socle'), statics));
// images et polices gardées 7 jours par les navigateurs en production ; en dev, toujours revalidées (un visuel changé
// s'affiche aussitôt). Scripts et feuilles (assets/js, assets/css) toujours revalidés sans ?v : un ancien script resté en
// cache une semaine ne correspondrait plus aux pages ni à l'API mises à jour.
app.use('/assets', express.static(join(config.root, 'assets'), {
  dotfiles: 'ignore', maxAge: config.production ? '7d' : 0,
  setHeaders: (res, chemin) => { if (/\.(js|mjs|css)$/.test(chemin) && !res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-cache'); },
}));
// fichiers envoyés sur le disque (dev uniquement : en production, ils sont sur le stockage distant)
if (storage.kind === 'local') app.use('/uploads', express.static(storage.dir, { dotfiles: 'ignore', index: false, redirect: false }));
const rootPages = pages(config.root), rootFiles = express.static(config.root, statics);
app.use((req, res, next) => {
  if (!/^\/([\w-]+(\.(html|css|js|txt|xml))?)?$/.test(req.path)) return next();
  if (entreprise.pagesPubliquesInactives?.includes(req.path.slice(1).replace(/\.html$/, '').toLowerCase())) return next();   // module éteint : 404
  if (/^\/404(\.html)?$/i.test(req.path)) return next();   // la page d'erreur ne s'affiche que comme vraie réponse 404
  // un nom sans extension n'est qu'une page (/faq → faq.html) : jamais un fichier tel quel (LICENSE, Dockerfile…)
  rootPages(req, res, () => (/\.\w+$/.test(req.path) ? rootFiles(req, res, next) : next()));
});
app.use((_req, res) => {
  try { res.status(404).type('html').send(withNonce(renderFile(join(config.root, '404.html')), res)); } catch { res.status(404).send('404'); }
});

// erreur imprévue dans une route : journalisée, réponse générique
// Requête fautive (JSON illisible, corps mal compressé, adresse mal encodée) : son 4xx, sans la journaliser (n'importe qui
// peut la provoquer, et un corps peut contenir un jeton). Corps trop lourd : 413 (un 500 ferait
// réessayer le bot pour rien). Image refusée : 400 avec son message.
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if ((err as { type?: string }).type === 'entity.too.large') { if (!res.headersSent) res.status(413).json({ error: 'Données trop volumineuses.' }); return; }
  if (err?.type === 'encoding.unsupported' || err?.type === 'charset.unsupported') {
    if (!res.headersSent) res.status(415).json({ error: 'Encodage de requête non pris en charge.' });
    return;
  }
  if (err instanceof ImageRefusee) { if (!res.headersSent) res.status(400).json({ error: err.message }); return; }
  const statut = (err as { status?: number }).status ?? 0;
  if (statut >= 400 && statut < 500) { if (!res.headersSent) res.status(statut).json({ error: 'requête illisible' }); return; }
  console.error((err as Error).stack || (err as Error).message || 'erreur inconnue');
  if (!res.headersSent) res.status(500).json({ error: 'erreur serveur' });
};
app.use(onError);

console.log(`Stockage des images : ${storage.kind === 'cdn' ? 'CDN' : storage.kind === 'local' ? `local, dev uniquement (${storage.dir})` : 'aucun (envoi désactivé)'}`);
console.log('Webhooks du bot : abonnements gérés depuis gestion/webhooks.html (permission « webhooks »)');
const serveur = app.listen(config.port, '0.0.0.0', () => console.log(`${site.nom} en écoute sur le port ${config.port} (${config.baseUrl})`));

// Arrêt demandé par Docker (mise à jour, redémarrage) : plus de nouvelle requête, celles en cours se terminent, puis la
// base est rendue. Après 8 s, on sort quand même (Docker coupe à 10).
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  serveur.close(() => { pool.end().catch(() => {}).finally(() => process.exit(0)); });
  serveur.closeIdleConnections();
  setTimeout(() => process.exit(0), 8000).unref();
});
