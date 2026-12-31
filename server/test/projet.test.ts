// ENTREPRISE — écran de paramétrage du projet (projet.ts) : une valeur acceptée à tort empêcherait le site de redémarrer, et l'écran ne
// doit exister nulle part ailleurs que sur le poste de développement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import { config } from '../src/socle/config.js';
import '../src/entreprise/index.js';
import { projet } from '../src/entreprise/routes/projet.js';
import { CATALOGUES, MODULES } from '../src/entreprise/modules.js';
import { PALETTES, STYLES } from '../src/entreprise/style.js';
import { lireProjet, NOM_MODELE, ProjetRefuse } from '../src/entreprise/projet.js';

const bon = { nom: ' Garage  du\nPort ', slogan: '', description: 'Réparation.', horaires: '18\u00a0h', couleur: '#C2410C', couleur_secondaire: '#0B1F3A', style: 'nuit', palette: 'sombre', modules: ['contrats', 'facturation', 'avis'] };

test('projet : valeurs nettoyées, clés du site gardées, modules dans l’ordre du registre', () => {
  const s = lireProjet(bon, { nom: 'x', devise: 'gardée' });
  assert.equal(s.nom, 'Garage du Port');
  assert.equal(s.slogan, '');
  assert.equal(s.horaires, '18\u00a0h');
  assert.equal(s.couleur, '#c2410c');
  assert.equal(s.couleur_secondaire, '#0b1f3a');
  assert.equal(s.couleur_fond, '');
  assert.equal(s.palette, 'sombre');
  assert.equal(s.devise, 'gardée');
  assert.equal(s.modules, 'avis facturation contrats');
  assert.ok(Object.values(s).every(v => typeof v === 'string'), 'site.json n’accepte que du texte');
  assert.equal(lireProjet({ ...bon, modules: [] }, {}).modules, '');
  assert.equal(lireProjet({ ...bon, modules: ['annonces'], catalogue: 'decoration' }, {}).catalogue, 'decoration');
  assert.ok(!('catalogue' in s), 'sans le module, rien n’est écrit');
});

test('projet : refuse ce qui empêcherait le site de démarrer', () => {
  for (const [cas, change] of Object.entries({
    'nom vide': { nom: '  ' }, 'nom absent': { nom: undefined }, 'nom trop long': { nom: 'a'.repeat(51) }, 'description vide': { description: '' },
    'couleur': { couleur: 'red' }, 'couleur piégée': { couleur: '#fff;}body{' }, 'secondaire piégée': { couleur_secondaire: '#fff;}body{' }, 'fond non texte': { couleur_fond: 1 }, 'style': { style: 'neon' }, 'style hérité': { style: 'constructor' }, 'palette': { palette: 'neon' }, 'palette absente': { palette: undefined }, 'palette héritée': { palette: 'constructor' },
    'module inconnu': { modules: ['avis', 'neon'] }, 'module hérité': { modules: ['toString'] }, 'module non texte': { modules: [1] }, 'dépendance': { modules: ['contrats'] }, 'catalogue absent': { modules: ['annonces'] }, 'catalogue inconnu': { modules: ['annonces'], catalogue: 'toString' },
  })) assert.throws(() => lireProjet({ ...bon, ...change }, {}), ProjetRefuse, cas);
});

test('projet : l’écran montre chaque module et chaque style, avec son image', () => {
  const page = readFileSync(join(config.root, 'server/src/entreprise/projet/projet.html'), 'utf8');
  assert.deepEqual([...page.matchAll(/data-module="(\w+)"/g)].map(m => m[1]).sort(), Object.keys(MODULES).sort());
  assert.deepEqual([...page.matchAll(/name="style" value="(\w+)"/g)].map(m => m[1]).sort(), Object.keys(STYLES).sort());
  assert.deepEqual([...page.matchAll(/name="palette" value="(\w+)"/g)].map(m => m[1]).sort(), Object.keys(PALETTES).sort());
  assert.deepEqual([...page.matchAll(/data-catalogue="(\w+)"/g)].map(m => m[1]), [...CATALOGUES]);
  for (const s of Object.keys(STYLES)) assert.ok(readFileSync(join(config.root, `server/src/entreprise/projet/${s}.webp`)).length);
});

test('projet : la remise à zéro rend les fichiers du modèle', () => {
  const base = (f: string) => readFileSync(join(config.root, 'server/src/entreprise/projet/base', f)), lire = (b: Buffer) => JSON.parse(b.toString('utf8')) as Record<string, string>;
  for (const f of ['logo.png', 'logo-mini.png', 'favicon.png']) assert.ok(base(f).length, f);
  const modele = lire(base('site.json')), actuel = lire(readFileSync(join(config.root, 'site.json')));
  assert.equal(modele.nom, NOM_MODELE);   // l'écran s'ouvre alors comme pour un projet neuf
  assert.ok(modele.modules!.split(' ').every(m => Object.hasOwn(MODULES, m)));
  if (actuel.nom === NOM_MODELE) assert.deepEqual(modele, actuel, 'site.json a changé dans le modèle : le recopier dans projet/base/');
});

test('projet : seulement une requête arrivée directement sur le poste', async () => {
  const app = express().use(express.json()).use(projet), srv = app.listen(0), port = (srv.address() as { port: number }).port;
  const statut = async (chemin: string, options: RequestInit = {}) => (await fetch(`http://localhost:${port}${chemin}`, options)).status;
  try {
    assert.equal(await statut('/projet'), 200);
    const proxy = { 'X-Forwarded-For': '203.0.113.9' };
    for (const chemin of ['/projet', '/projet/nuit.webp', '/api/projet', '/api/projet/palette?style=nuit&couleur=%232563eb']) assert.equal(await statut(chemin, { headers: proxy }), 404, chemin);
    assert.equal(await statut('/api/projet/logo/couleurs', { method: 'POST', headers: proxy }), 404);
    assert.equal(await statut('/api/projet/palette?style=nuit&couleur=%232563eb'), 200);
    for (const piege of ['style=neon&couleur=%232563eb', 'style=nuit&couleur=red', 'style=nuit&couleur=%232563eb&couleur_fond=%7D*']) assert.equal(await statut(`/api/projet/palette?${piege}`), 400, piege);
    assert.equal(await statut('/api/projet', { method: 'PUT', headers: { ...proxy, 'Content-Type': 'application/json' }, body: JSON.stringify(bon) }), 404);
    for (const chemin of ['/api/projet/logo', '/api/projet/reinitialiser']) assert.equal(await statut(chemin, { method: 'POST', headers: proxy }), 404, chemin);
  } finally { srv.close(); }
});

test('projet : un logo est refusé d’après son contenu, pas d’après le type annoncé', async () => {
  const app = express().use(projet), srv = app.listen(0), port = (srv.address() as { port: number }).port;
  try {
    // l'ordre compte : si le contrôle cède, la première adresse échoue avant que la seconde n'écrive dans assets/
    for (const chemin of ['/api/projet/logo/couleurs', '/api/projet/logo']) {
      const corps = new FormData();
      corps.append('image', new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>'], { type: 'image/png' }), 'logo.png');
      const r = await fetch(`http://localhost:${port}${chemin}`, { method: 'POST', body: corps });
      assert.equal(r.status, 400, chemin);
      assert.match((await r.json() as { error: string }).error, /illisible/);
    }
  } finally { srv.close(); }
});

test('projet : routes absentes sans la connexion de développement', async () => {
  const env = { ...process.env, DEV_LOGIN: '', DISCORD_BOT_TOKEN: '', SESSION_SECRET: 'x'.repeat(40), DISCORD_CLIENT_ID: '1', DISCORD_CLIENT_SECRET: '1', DISCORD_GUILD_ID: '123456789012345678' };
  const code = `const { entreprise } = await import('./src/entreprise/index.js'); const chemins = entreprise.routes.flatMap(r => r.stack.map(c => String(c.route?.path ?? ''))); console.log('PROJET', chemins.filter(c => c.includes('projet')).length, chemins.length > 50); process.exit(0);`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { env, cwd: join(config.root, 'server') });
  assert.match(stdout, /PROJET 0 true/);
});
