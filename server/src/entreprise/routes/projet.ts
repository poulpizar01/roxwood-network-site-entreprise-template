// ENTREPRISE — écran de paramétrage du projet, en développement seulement : index.ts ne monte ces routes qu'avec DEV_LOGIN (refusé en
// production et hors de localhost, config.ts), et chacune n'accepte qu'une requête arrivée directement sur la machine. En ligne,
// l'adresse répond 404 à tout le monde. La page et ses images restent dans server/, jamais servi : rien n'en part non plus.
import { copyFileSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router, type RequestHandler, type Response } from 'express';
import sharp from 'sharp';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { body, requeteLocale } from '../../socle/http.js';
import { recevoirImage } from '../../socle/images.js';
import { nuances, renderFile, site, withNonce } from '../../socle/site.js';
import { couleursLogo } from '../couleurs-logo.js';
import { pageAnnonces } from '../annonces.js';
import { MODULES, typeCatalogue } from '../modules.js';
import { CHAMPS, lireProjet, NOM_MODELE, ProjetRefuse } from '../projet.js';
import { palette, PALETTE_DEFAUT, PALETTES, STYLES } from '../style.js';

const DOSSIER = join(config.root, 'server/src/entreprise/projet'), FICHIER = join(config.root, 'site.json');
const lire = () => JSON.parse(readFileSync(FICHIER, 'utf8')) as Record<string, unknown>;
const LOGOS = ['logo.png', 'logo-mini.png', 'favicon.png'];
// type du catalogue déjà rempli : il ne se change plus (null : libre)
const catalogueFige = async () => (await prisma.annonce.count() ? pageAnnonces()?.depart ?? null : null);
const demarrage = Date.now();   // change au redémarrage : la page sait que ses choix sont en place

// le type annoncé par le navigateur ne prouve rien : un SVG nommé .png passe recevoirImage, d'où la lecture du contenu
async function controlerFormat(image: Buffer) {
  const { format } = await sharp(image, { limitInputPixels: 25_000_000 }).metadata();
  if (!['jpeg', 'png', 'webp'].includes(format ?? '')) throw new Error(`format refusé : ${format}`);
}
// 160 px suffisent à compter les couleurs ; une image illisible est refusée comme à l'enregistrement
const lireCouleurs = async (image: Buffer | string) => couleursLogo(await sharp(image, { limitInputPixels: 25_000_000 }).resize(160, 160, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').ensureAlpha().raw().toBuffer());
const ILLISIBLE = 'Cette image est illisible. Essayez un autre fichier PNG, JPEG ou WebP.';

const local: RequestHandler = (req, _res, next) => { if (requeteLocale(req)) next(); else next('router'); };

export const projet = Router();
console.log(`Paramétrage du projet : ${config.baseUrl}/projet`);

// premier lancement : l'adresse du site ouvre le paramétrage (la vitrine reste visible sur /index.html)
if (site.nom === NOM_MODELE) projet.get('/', local, (_req, res) => { res.redirect('/projet'); });
projet.get('/projet', local, (_req, res) => { res.set('Cache-Control', 'no-store').type('html').send(withNonce(renderFile(join(DOSSIER, 'projet.html')), res)); });
projet.get(/^\/projet\/(enseigne|comptoir|nuit)\.webp$/, local, (req, res) => { res.sendFile(join(DOSSIER, `${req.params[0]}.webp`)); });

projet.get('/api/projet', local, async (_req, res) => {
  const s = lire(), neuf = s.nom === NOM_MODELE, fige = await catalogueFige();
  // projet neuf : les textes d'exemple du modèle ne sont pas des réponses, les champs s'ouvrent vides
  const valeurs = Object.fromEntries(Object.keys(CHAMPS).map(c => [c, neuf ? '' : s[c] ?? '']));
  res.json({ demarrage, neuf, catalogueFige: !!fige, logo: await lireCouleurs(join(config.root, 'assets/logo.png')).catch(() => couleursLogo(new Uint8Array())),
    valeurs: { ...valeurs, couleur: site.couleur, couleur_secondaire: s.couleur_secondaire ?? '', couleur_fond: s.couleur_fond ?? '', style: site.style, palette: site.palette, catalogue: fige ?? typeCatalogue, modules: String(s.modules ?? '').split(' ').filter(Boolean) },
    requiert: Object.fromEntries(Object.entries(MODULES).map(([m, d]) => [m, d.requiert ?? []])) });
});

// couleurs d'un logo pas encore enregistré
projet.post('/api/projet/logo/couleurs', local, ...recevoirImage, async (req, res) => {
  try { await controlerFormat(req.file!.buffer); res.json(await lireCouleurs(req.file!.buffer)); } catch { res.status(400).json({ error: ILLISIBLE }); }
});

// aperçu : les variables de theme.css qui dépendent des couleurs, recalculées pour des choix pas encore enregistrés
projet.get('/api/projet/palette', local, (req, res) => {
  const lu = (c: string) => String(req.query[c] ?? ''), style = lu('style'), [couleur, seconde, fond] = ['couleur', 'couleur_secondaire', 'couleur_fond'].map(lu) as [string, string, string];
  if (!Object.hasOwn(STYLES, style) || !couleur || ![couleur, seconde, fond].every(c => /^(#[0-9a-f]{6})?$/i.test(c))) { res.status(400).json({ error: 'Couleurs invalides.' }); return; }
  const choisie = Object.hasOwn(PALETTES, lu('palette')) ? lu('palette') : PALETTE_DEFAUT;
  // les quatre, pour les cartes où l'on choisit ; la choisie, pour le grand aperçu
  const palettes = Object.fromEntries(Object.keys(PALETTES).map(p => [p, palette(style, couleur, seconde, fond, p)]));
  const valeurs: Record<string, string> = { couleur, ...nuances(couleur), ...palettes[choisie] };
  const lignes = readFileSync(join(config.root, 'theme.css'), 'utf8').matchAll(/(--[\w-]+|color-scheme):([^;{}]*\{\{(\w+)\}\}[^;]*);/g);
  res.json({ palettes, css: `:root{${[...lignes].filter(l => l[3]! in valeurs).map(l => `${l[1]}:${l[2]!.replace(`{{${l[3]}}}`, valeurs[l[3]!]!)}`).join(';')}}` });
});

// logo : les trois tailles livrées avec le site (en-têtes, icône d'onglet)
projet.post('/api/projet/logo', local, ...recevoirImage, async (req, res) => {
  if (!req.file) { res.status(400).json({ error: 'Choisissez une image PNG, JPEG ou WebP.' }); return; }
  let tailles: Buffer[];
  try {
    await controlerFormat(req.file.buffer);
    tailles = await Promise.all([512, 128, 64].map(t => sharp(req.file!.buffer, { limitInputPixels: 25_000_000 }).rotate().resize(t, t, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()));
  } catch { res.status(400).json({ error: ILLISIBLE }); return; }
  for (const [i, f] of LOGOS.entries()) writeFileSync(join(config.root, 'assets', f), tailles[i]!);
  // un logo réglé dans la gestion l'emporte sur le fichier du site
  const masque = await prisma.apparenceImage.count({ where: { cle: 'logo' } });
  res.json({ avertissement: masque ? 'Un logo réglé dans la gestion (Paramètres, onglet Images) s’affiche à la place : retirez-le pour voir celui-ci.' : null });
});

// site.json se lit au démarrage : le serveur s'arrête proprement, Docker le relance (restart, compose.yaml)
function redemarrer(res: Response) {
  res.on('finish', () => setTimeout(() => process.kill(process.pid, 'SIGTERM'), 200));
  res.json({ ok: true });
}

// remise à zéro : les fichiers du modèle, copiés tels quels (projet/base/) ; git n'y voit alors plus aucune modification
projet.post('/api/projet/reinitialiser', local, (_req, res) => {
  for (const f of LOGOS) copyFileSync(join(DOSSIER, 'base', f), join(config.root, 'assets', f));
  copyFileSync(join(DOSSIER, 'base/site.json'), `${FICHIER}.tmp`);
  renameSync(`${FICHIER}.tmp`, FICHIER);
  redemarrer(res);
});

projet.put('/api/projet', local, async (req, res) => {
  // écrit à côté puis renommé : un arrêt en cours d'écriture ne laisse pas un site.json tronqué (le serveur ne démarrerait plus)
  const temporaire = `${FICHIER}.tmp`;
  try {
    const s = lireProjet(body(req), lire()), fige = await catalogueFige();
    if (String(s.modules).split(' ').includes('annonces') && fige && s.catalogue !== fige) throw new ProjetRefuse('Le catalogue contient déjà des annonces : supprimez-les pour changer ce qu’il présente.');
    writeFileSync(temporaire, JSON.stringify(s, null, 2) + '\n');
    renameSync(temporaire, FICHIER);
  } catch (e) {
    rmSync(temporaire, { force: true });
    if (!(e instanceof ProjetRefuse)) throw e;
    res.status(400).json({ error: e.message }); return;
  }
  redemarrer(res);
});
