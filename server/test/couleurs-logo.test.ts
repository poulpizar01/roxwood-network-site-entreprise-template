// ENTREPRISE — couleurs du logo (couleurs-logo.ts) : ce que l'écran de paramétrage propose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { couleursLogo } from '../src/entreprise/couleurs-logo.js';

const image = (...zones: [string, number, number?][]) => Uint8Array.from(zones.flatMap(([hex, n, a = 255]) => Array.from({ length: n }, () => [...[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), a]).flat()));

test('logo à deux couleurs : reprises telles quelles, blanc, gris et transparent ignorés', () => {
  const r = couleursLogo(image(['#ffffff', 900], ['#808080', 500], ['#00ff00', 900, 0], ['#0b1f3a', 300], ['#f97316', 90]));
  assert.deepEqual(r, { couleurs: ['#0b1f3a', '#f97316'], principale: r.principale, secondaire: r.secondaire, foncee: r.foncee, conseil: 'claire' });
  assert.deepEqual([r.principale, r.secondaire].sort(), ['#0b1f3a', '#f97316']);
});
test('logo d’une couleur : liseré et nuance voisine ne font pas une secondaire', () => {
  assert.deepEqual(couleursLogo(image(['#2563eb', 500], ['#2f6af0', 60], ['#dc2626', 8])), { couleurs: ['#2563eb'], principale: '#2563eb', secondaire: '', foncee: '', conseil: 'sombre' });
});
test('logo doré en relief : l’or franc en principale, pas l’ombre qui couvre le plus de place ; une autre nuance d’or n’est pas une secondaire', () => {
  const r = couleursLogo(image(['#633c03', 400], ['#87590a', 220], ['#f7d867', 170], ['#c79927', 120], ['#a77816', 100]));
  assert.equal(r.principale, '#c79927'); assert.equal(r.secondaire, '');
  assert.equal(r.foncee, '#633c03');
  assert.equal(r.conseil, 'sombre');
});
test('palette conseillée : du blanc dans le logo, Claire ; sinon Sombre s’il s’y détache, Teintée s’il s’y perdrait', () => {
  const conseil = (...z: [string, number][]) => couleursLogo(image(...z)).conseil;
  assert.equal(conseil(['#c8102e', 80], ['#ffffff', 20]), 'claire');
  assert.equal(conseil(['#f7d867', 60], ['#633c03', 40]), 'sombre');
  assert.equal(conseil(['#0b1f3a', 90], ['#f97316', 10]), 'teintee');
});
test('logo bleu nuit et orange : le bleu nuit, seul de sa teinte, n’est pas éclairci', () => {
  assert.deepEqual(couleursLogo(image(['#0b1f3a', 900], ['#f97316', 100])).couleurs, ['#0b1f3a', '#f97316']);
});
test('logo noir, blanc ou gris, ou vide : rien à reprendre', () => {
  for (const p of [image(['#000000', 50], ['#ffffff', 50], ['#7c7f86', 50]), new Uint8Array()]) assert.deepEqual(couleursLogo(p), { couleurs: [], principale: '', secondaire: '', foncee: '', conseil: 'claire' });
});
test('logo très coloré : cinq couleurs au plus', () => {
  assert.equal(couleursLogo(image(['#ff0000', 90], ['#00ff00', 80], ['#0000ff', 70], ['#ffff00', 60], ['#ff00ff', 50], ['#00ffff', 40], ['#7c2d12', 30])).couleurs.length, 5);
});
