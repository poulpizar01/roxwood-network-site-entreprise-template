// ENTREPRISE — simulateur de tarifs : chaque option a un prix dans chaque catégorie, et la section n'est écrite que là où elle est prévue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { CATEGORIES, FAMILLES, injecterSimulateur } from '../src/entreprise/simulateur.js';

const page = readFileSync(join(config.root, 'index.html'), 'utf8');

test('grille : quatre prix positifs par catégorie, aucun nom en double', () => {
  for (const [nom, ...prix] of CATEGORIES) assert.ok(prix.length === 4 && prix.every(p => Number.isInteger(p) && p > 0), nom);
  assert.equal(new Set(CATEGORIES.map(c => c[0])).size, CATEGORIES.length);
  for (const f of FAMILLES) assert.equal(new Set(f.options.map(o => o[0])).size, f.options.length, f.nom);
});

test('index.html : section cachée tant que le module n’est pas allumé', () => {
  assert.match(page, /id="simulateur" data-si-simulateur hidden>\s*<div class="wrap" id="simulateur-contenu"><\/div>/);
});

test('section écrite par le serveur : montrée, toutes les options, une famille ouverte, prix de la première catégorie', () => {
  const html = injecterSimulateur(page);
  assert.match(html, /<section class="section" id="simulateur">/);
  assert.equal(html.match(/class="sim__option"/g)?.length, FAMILLES.reduce((n, f) => n + f.options.length, 0));
  assert.equal(html.match(/<option data-prix="\d+ \d+ \d+ \d+">/g)?.length, CATEGORIES.length);
  assert.equal(html.match(/aria-expanded="true" aria-controls="sim-famille/g)?.length, 1);
  assert.match(html, /<span>Moteur<\/span><span class="sim__prix" data-tarif="0">200\u00a0\$</);
  assert.match(html, /<span>Couleur nacrée<\/span><span class="sim__prix" data-tarif="2">100\u00a0\$</);
});

test('page sans la section : rendue telle quelle', () => {
  assert.equal(injecterSimulateur('<main></main>'), '<main></main>');
});
