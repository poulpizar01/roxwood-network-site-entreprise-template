// ENTREPRISE — style de la vitrine (style.ts) : choix absent ou inconnu, texte lisible sur toute couleur du site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { STYLES, contraste, palette, texteSur, valeursStyle } from '../src/entreprise/style.js';

test('style : celui de site.json ; absent, inconnu ou piégé, Enseigne', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', style: 'nuit' }).style, 'nuit');
  for (const style of [undefined, '', 'neon', '../theme', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', style: style as string }).style, 'enseigne');
});

test('palette : textes et états lisibles sur leur fond, quelles que soient les trois couleurs', () => {
  const c = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#808080', '#c2410c', '#0b1f3a'];
  for (const style of Object.keys(STYLES)) for (const a of c) for (const s of ['', ...c]) for (const f of ['', ...c]) {
    const p = palette(style, a, s, f), cas = [style, a, s, f].join(' ');
    for (const [texte, fond] of [['texte_discret', 'fond_page'], ['texte_discret', 'fond_marque'], ['accent_texte', 'fond_marque'], ['etat_erreur', 'fond_page'], ['sur_seconde', 'seconde'], ['texte_bouton_accent', 'bouton_accent'], ['texte_souche', 'souche']] as const)
      assert.ok(contraste(p[texte]!, p[fond]!) >= 4.5, `${cas} : ${texte}`);
    for (const point of ['point_attente', 'point_ok', 'point_non']) assert.ok(contraste(p[point]!, p.fond_page!) >= 3, `${cas} : ${point}`);
  }
});

test('palette : --accent-dark se lit comme texte sur les fonds de la gestion, inchangé quand il se lisait déjà', () => {
  const theme = readFileSync(join(config.root, 'theme.css'), 'utf8');
  const fonds = ['bg2', 'bg', 'bg3'].map(v => new RegExp(`--${v}:(#[0-9a-f]{6})`).exec(theme)![1]!);
  // teinte la plus forte posée sous ce texte : l'accent à 25 % sur le fond le plus sombre
  const teinte = (a: string) => '#' + [1, 3, 5].map(i => Math.round(parseInt(fonds[2]!.slice(i, i + 2), 16) * 0.75 + parseInt(a.slice(i, i + 2), 16) * 0.25).toString(16).padStart(2, '0')).join('');
  for (const a of ['#ffee00', '#7dd3fc', '#fdfdfd', '#050505', '#2563eb']) {
    const lu = palette('enseigne', a).accent_lisible!;
    for (const fond of [...fonds, teinte(a)]) assert.ok(contraste(lu, fond) >= 4.5, `${a} : ${lu} sur ${fond}`);
  }
  assert.equal(palette('nuit', '#2563eb').accent_lisible, '#1a45a5');
});

test('palette : couleurs facultatives vides ou fausses, la principale sert partout', () => {
  const nu = valeursStyle({ couleur: '#2563eb' });
  assert.equal(nu.seconde, '#2563eb'); assert.equal(nu.teinte, '#2563eb'); assert.equal(nu.fond_page, '#ffffff'); assert.equal(nu.bouton_accent, '#ffffff');
  assert.deepEqual(valeursStyle({ couleur: '#2563eb', couleur_secondaire: 'red;}body{', couleur_fond: '#fff' }), nu);
  assert.equal(palette('enseigne', '#2563eb', '#dc2626').danger_fond, 'transparent');   // bouton rouge : « Annuler » passe en contour
  assert.equal(palette('enseigne', '#2563eb').danger_fond, '#b92525');
});

test('palette : cartes, textes et sections sombres suivent la teinte du fond, et restent lisibles', () => {
  const chaud = (hex: string) => parseInt(hex.slice(1, 3), 16) - parseInt(hex.slice(5, 7), 16);   // rouge moins bleu
  for (const style of Object.keys(STYLES)) for (const teinte of ['#c79927', '#633c03', '#2563eb', '#00ff00', '#000000', '#ffffff', '#808080']) {
    const p = palette(style, '#2563eb', '', teinte);
    for (const f of ['fond_page', 'fond_marque', 'surface', 'creux']) { assert.match(p[f]!, /^#[0-9a-f]{6}$/); assert.ok(contraste(p.encre!, p[f]!) >= 7, `${style} ${teinte} : ${f}`); }
    assert.ok(contraste(style === 'nuit' ? p.encre! : p.surface!, p.bloc!) >= 7, `${style} ${teinte} : bloc`);
    for (const f of ['fond_page', 'surface']) assert.ok(contraste(p.contour_champ!, p[f]!) >= 3, `${style} ${teinte} : champ`);
    for (const c of ['fond_page', 'fond_marque', 'surface', 'creux', 'encre', 'bloc', 'trait']) {
      if (teinte === '#c79927' || teinte === '#633c03') assert.ok(chaud(p[c]!) > 0, `${style} : ${c} doit être chaud`);
      if (teinte === '#808080') assert.equal(chaud(p[c]!), 0, `${style} : ${c} doit rester gris`);
    }
  }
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
