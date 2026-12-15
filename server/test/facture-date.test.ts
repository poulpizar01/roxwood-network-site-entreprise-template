// ENTREPRISE — date d'une facture saisie : l'heure réelle le jour même, un jour sans heure sinon (instantFacture, texte.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { instantFacture, jourParis } from '../src/entreprise/texte.js';

test('aujourd’hui : l’instant même, à la seconde près', () => {
  const avant = Date.now();
  const t = instantFacture(jourParis()).getTime();
  assert.ok(t >= avant && t <= Date.now());
});

test('un autre jour : minuit UTC pile (le navigateur l’affiche sans heure)', () => {
  assert.equal(instantFacture('2026-01-05').toISOString(), '2026-01-05T00:00:00.000Z');
  assert.equal(instantFacture('2026-07-05').getTime() % 86400000, 0);
});
