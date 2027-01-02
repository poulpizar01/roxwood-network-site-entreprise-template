// ENTREPRISE — récapitulatif d'un salon (salon-message.ts) : rien de saisi ne devient une mention, limites de Discord
// tenues, champs vides absents ; rôle notifié contrôlé.
import test from 'node:test';
import assert from 'node:assert/strict';
import { brut, encadre, lireRole } from '../src/entreprise/salon-message.js';

test('encadré : champs vides absents, texte court sous les champs', () => {
  const e = encadre('Demande de devis', 'DEM-00018', { lignes: ['Conseil'], champs: [['Demandeur', 'Camille'], ['Entreprise', null], ['Budget', '']], texte: ['Message', 'Bonjour'] });
  assert.equal(e.title, 'Demande de devis — DEM-00018');
  assert.equal(e.description, '• Conseil');
  assert.deepEqual(e.fields.map(f => [f.name, f.inline]), [['Demandeur', true], ['Message', false]]);
  assert.match(e.footer.text, /^DEM-00018 · /);
  assert.ok(!('description' in encadre('Contact', 'DEM-1', { champs: [['Demandeur', 'x']] })));
});

test('encadré : un texte long passe dans la description, sous les limites de Discord', () => {
  const e = encadre('Demande', 'DEM-1', { lignes: ['x'], champs: Array.from({ length: 8 }, (_, i) => [`Champ ${i}`, brut('-'.repeat(100))] as [string, string]), texte: ['Message', brut('*'.repeat(2000))] });
  const total = e.title.length + e.description!.length + e.footer.text.length + e.fields.reduce((t, f) => t + f.name.length + f.value.length, 0);
  assert.ok(e.description!.length <= 4096 && total <= 6000, `${e.description!.length} / ${total}`);
  assert.ok(e.description!.includes('**Message**'));
  assert.match(encadre('D', 'R', { lignes: [brut('*'.repeat(3000))], champs: [] }).description!, /[^\\]…$/);
});

test('texte saisi : ni mention, ni Markdown', () => {
  assert.equal(brut('@everyone <@&1> **x**'), '\\@everyone <\\@&1\\> \\*\\*x\\*\\*');
});

test('rôle notifié : vide = aucun, identifiant contrôlé', () => {
  assert.equal(lireRole(' '), null);
  assert.equal(lireRole('900000000000000002'), '900000000000000002');
  for (const v of ['everyone', '12', '<@&900000000000000002>']) assert.throws(() => lireRole(v), /invalide/);
});
