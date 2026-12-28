// ENTREPRISE — écran de paramétrage du projet, en développement seulement : index.ts ne monte ces routes qu'avec DEV_LOGIN (refusé en
// production et hors de localhost, config.ts), et chacune n'accepte qu'une requête arrivée directement sur la machine. En ligne,
// l'adresse répond 404 à tout le monde. La page et ses images restent dans server/, jamais servi : rien n'en part non plus.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router, type RequestHandler } from 'express';
import sharp from 'sharp';
import { config } from '../../socle/config.js';
import { prisma } from '../../socle/db.js';
import { body, requeteLocale } from '../../socle/http.js';
import { recevoirImage } from '../../socle/images.js';
import { renderFile, site, withNonce } from '../../socle/site.js';
import { MODULES } from '../modules.js';
import { CHAMPS, lireProjet, NOM_MODELE, ProjetRefuse } from '../projet.js';

const DOSSIER = join(config.root, 'server/src/entreprise/projet'), FICHIER = join(config.root, 'site.json');
const lire = () => JSON.parse(readFileSync(FICHIER, 'utf8')) as Record<string, unknown>;
const demarrage = Date.now();   // change au redémarrage : la page sait que ses choix sont en place

const local: RequestHandler = (req, _res, next) => { if (requeteLocale(req)) next(); else next('router'); };

export const projet = Router();
console.log(`Paramétrage du projet : ${config.baseUrl}/projet`);

// premier lancement : l'adresse du site ouvre le paramétrage (la vitrine reste visible sur /index.html)
if (site.nom === NOM_MODELE) projet.get('/', local, (_req, res) => { res.redirect('/projet'); });
projet.get('/projet', local, (_req, res) => { res.set('Cache-Control', 'no-store').type('html').send(withNonce(renderFile(join(DOSSIER, 'projet.html')), res)); });
projet.get(/^\/projet\/(enseigne|comptoir|nuit)\.webp$/, local, (req, res) => { res.sendFile(join(DOSSIER, `${req.params[0]}.webp`)); });

projet.get('/api/projet', local, (_req, res) => {
  const s = lire(), neuf = s.nom === NOM_MODELE;
  // projet neuf : les textes d'exemple du modèle ne sont pas des réponses, les champs s'ouvrent vides
  const valeurs = Object.fromEntries(Object.keys(CHAMPS).map(c => [c, neuf ? '' : s[c] ?? '']));
  res.json({ demarrage, valeurs: { ...valeurs, couleur: site.couleur, style: site.style, modules: String(s.modules ?? '').split(' ').filter(Boolean) },
    requiert: Object.fromEntries(Object.entries(MODULES).map(([m, d]) => [m, d.requiert ?? []])) });
});

// logo : les trois tailles livrées avec le site (en-têtes, icône d'onglet)
projet.post('/api/projet/logo', local, ...recevoirImage, async (req, res) => {
  if (!req.file) { res.status(400).json({ error: 'Choisissez une image PNG, JPEG ou WebP.' }); return; }
  let tailles: Buffer[];
  try {
    tailles = await Promise.all([512, 128, 64].map(t => sharp(req.file!.buffer, { limitInputPixels: 25_000_000 }).rotate().resize(t, t, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()));
  } catch { res.status(400).json({ error: 'Cette image est illisible. Essayez un autre fichier PNG, JPEG ou WebP.' }); return; }
  for (const [i, f] of ['logo.png', 'logo-mini.png', 'favicon.png'].entries()) writeFileSync(join(config.root, 'assets', f), tailles[i]!);
  // un logo réglé dans la gestion l'emporte sur le fichier du site
  const masque = await prisma.apparenceImage.count({ where: { cle: 'logo' } });
  res.json({ avertissement: masque ? 'Un logo réglé dans la gestion (Paramètres, Apparence) s’affiche à la place : retirez-le pour voir celui-ci.' : null });
});

projet.put('/api/projet', local, (req, res) => {
  try {
    writeFileSync(FICHIER, JSON.stringify(lireProjet(body(req), lire()), null, 2) + '\n');
  } catch (e) {
    if (!(e instanceof ProjetRefuse)) throw e;
    res.status(400).json({ error: e.message }); return;
  }
  // site.json se lit au démarrage : le serveur s'arrête proprement, Docker le relance (restart, compose.yaml)
  res.on('finish', () => setTimeout(() => process.kill(process.pid, 'SIGTERM'), 200));
  res.json({ ok: true });
});
