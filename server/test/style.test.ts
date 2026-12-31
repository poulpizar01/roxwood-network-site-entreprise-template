// ENTREPRISE — style de la vitrine (style.ts) : choix absent ou inconnu, texte lisible sur toute couleur du site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { PALETTES, STYLES, contraste, palette, texteSur, valeursStyle } from '../src/entreprise/style.js';

test('style : celui de site.json ; absent, inconnu ou piégé, Enseigne', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', style: 'nuit' }).style, 'nuit');
  for (const style of [undefined, '', 'neon', '../theme', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', style: style as string }).style, 'enseigne');
});

const COULEURS = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#808080', '#c2410c', '#0b1f3a', '#c79927', '#7dd3fc'];
const toutes = (f: (p: Record<string, string>, cas: string, style: string) => void, secondaires = ['', ...COULEURS], fonds = ['', '#ffff00', '#0b1f3a', '#808080']) => {
  for (const style of Object.keys(STYLES)) for (const choix of Object.keys(PALETTES)) for (const a of COULEURS) for (const s of secondaires) for (const fond of fonds) f(palette(style, a, s, fond, choix), [style, choix, a, s, fond].join(' '), style);
};

test('palette : tout texte se lit sur son fond, quels que soient les couleurs, le style et la palette', () => {
  const paires = [['texte_discret', 'fond_page'], ['texte_discret', 'fond_marque'], ['accent_texte', 'fond_marque'], ['etat_erreur', 'fond_page'], ['encre', 'fond_page'], ['encre', 'fond_marque'], ['encre', 'surface'], ['encre', 'creux'],
    ['sur_seconde', 'seconde'], ['texte_bouton_accent', 'bouton_accent'], ['texte_souche', 'souche'], ['texte_bouton_bloc', 'bouton_bloc'], ['sur_aplat', 'aplat'],
    ['g_encre', 'g_creux'], ['g_discret', 'g_creux'], ['g_discret', 'g_page'], ['accent_lisible', 'g_page'], ['accent_lisible', 'g_creux'], ['g_ok', 'g_creux'], ['g_alerte', 'g_creux'], ['g_erreur', 'g_creux'],
    ['menu_texte', 'menu_fond'], ['menu_discret', 'menu_fond'], ['menu_discret', 'menu_creux'], ['menu_actif_texte', 'menu_actif']] as const;
  toutes((p, cas, style) => {
    for (const [cle, v] of Object.entries(p)) if (v.startsWith('#')) assert.match(v, /^#[0-9a-f]{6}$/i, `${cas} : ${cle}`);
    for (const [texte, fond] of paires) assert.ok(contraste(p[texte]!, p[fond]!) >= 4.5, `${cas} : ${texte} ${p[texte]} sur ${fond} ${p[fond]}`);
    assert.ok(contraste(style === 'nuit' ? p.encre! : p.surface!, p.bloc!) >= 7, `${cas} : bloc`);
    for (const point of ['point_attente', 'point_ok', 'point_non', 'contour_champ']) assert.ok(contraste(p[point]!, p.fond_page!) >= 3, `${cas} : ${point}`);
    assert.ok(contraste(p.bouton_accent!, p.aplat!) >= 2.2, `${cas} : le bouton se perd dans l’aplat`);
    assert.ok(contraste(p.bouton_bloc!, p.bloc!) >= 2.2, `${cas} : le bouton se perd dans la section sombre`);
    assert.ok(contraste(p.menu_ok!, p.menu_fond!) >= 3, `${cas} : le point « en service » se perd dans le menu`);
    assert.ok(contraste(p.menu_actif!, p.menu_fond!) >= 2.2, `${cas} : la rubrique en cours se perd dans le menu`);
  });
});

test('palette : les quatre donnent quatre sites différents, pour toute couleur', () => {
  for (const style of Object.keys(STYLES)) for (const c of COULEURS.filter(x => !['#000000', '#ffffff', '#808080'].includes(x))) {
    const vues = Object.keys(PALETTES).map(p => { const v = palette(style, c, '', '', p); return [v.aplat, v.seconde, v.fond_page, v.menu_fond].join(); });
    assert.equal(new Set(vues).size, vues.length, `${style} ${c}`);
  }
});

test('palette : une couleur grise ne teinte rien, un jaune assombri vire au brun et pas au kaki', () => {
  const p = palette('comptoir', '#808080');
  for (const c of ['fond_page', 'surface', 'encre', 'aplat', 'menu_fond']) assert.equal(new Set([1, 3, 5].map(i => p[c]!.slice(i, i + 2))).size, 1, c);
  const [r, v, b] = [1, 3, 5].map(i => parseInt(palette('comptoir', '#facc15').aplat!.slice(i, i + 2), 16)) as [number, number, number];
  assert.ok(r > v * 1.2 && v > b, 'brun');
});

test('palette : absente ou inconnue, Contraste', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', palette: 'duo' }).palette, 'duo');
  for (const p of [undefined, '', 'neon', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', palette: p as string }).palette, 'contraste');
});

test('palette : couleurs facultatives vides ou fausses, la principale sert partout', () => {
  const nu = valeursStyle({ couleur: '#2563eb' });
  assert.equal(nu.seconde, '#2563eb'); assert.equal(nu.teinte, '#2563eb');
  assert.deepEqual(valeursStyle({ couleur: '#2563eb', couleur_secondaire: 'red;}body{', couleur_fond: '#fff' }), nu);
  assert.equal(palette('enseigne', '#2563eb', '#dc2626').danger_fond, 'transparent');   // bouton rouge : « Annuler » passe en contour
  assert.equal(palette('enseigne', '#2563eb').danger_fond, '#b92525');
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
