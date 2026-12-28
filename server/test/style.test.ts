// ENTREPRISE — style de la vitrine (style.ts) : choix absent ou inconnu, texte lisible sur toute couleur du site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { STYLES, contraste, texteSur, valeursStyle } from '../src/entreprise/style.js';

test('style : celui de site.json ; absent, inconnu ou piégé, Enseigne', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', style: 'nuit' }).style, 'nuit');
  for (const style of [undefined, '', 'neon', '../theme', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', style: style as string }).style, 'enseigne');
});

test('style : chaque style a sa feuille et sa police dans assets/', () => {
  for (const [cle, { police }] of Object.entries(STYLES)) {
    assert.ok(readFileSync(join(config.root, `assets/css/style-${cle}.css`), 'utf8').length);
    assert.ok(readFileSync(join(config.root, `assets/fonts/${police}.woff2`)).length);
  }
});

test('texte sur la couleur : blanc sur sombre, encre sur clair, toujours 4,5:1', () => {
  assert.equal(texteSur('#2563eb'), '#ffffff');
  assert.equal(texteSur('#263238'), '#ffffff');
  assert.equal(texteSur('#facc15'), '#17181c');
  const p = ['00', '33', '66', '80', '99', 'cc', 'ff'];
  for (const r of p) for (const v of p) for (const b of p) {
    const couleur = `#${r}${v}${b}`, { sur_accent, inverse_accent } = valeursStyle({ couleur });
    assert.ok(contraste(couleur, sur_accent!) >= 4.5, couleur);
    assert.ok(contraste(sur_accent!, inverse_accent!) >= 4.5, `bouton sur ${couleur}`);
  }
});
