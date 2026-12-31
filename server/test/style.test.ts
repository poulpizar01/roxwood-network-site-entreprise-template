// ENTREPRISE — style de la vitrine (style.ts) : choix absent ou inconnu, texte lisible sur toute couleur du site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
import { PALETTES, STYLES, contraste, PALIERS_MENU, palette, palierMenu, texteSur, valeursStyle } from '../src/entreprise/style.js';

test('style : celui de site.json ; absent, inconnu ou piégé, Enseigne', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', style: 'nuit' }).style, 'nuit');
  for (const style of [undefined, '', 'neon', '../theme', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', style: style as string }).style, 'enseigne');
});

const COULEURS = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#808080', '#c2410c', '#0b1f3a', '#c79927', '#7dd3fc'];
const toutes = (f: (p: Record<string, string>, cas: string, style: string) => void, secondaires = ['', ...COULEURS], fonds = ['', '#ffff00', '#0b1f3a', '#808080']) => {
  for (const style of Object.keys(STYLES)) for (const choix of Object.keys(PALETTES)) for (const a of COULEURS) for (const s of secondaires) for (const fond of fonds) f(palette(style, a, s, fond, choix), [style, choix, a, s, fond].join(' '), style);
};

test('Enseigne : le texte posé sur la photo se lit à travers le filtre de couleur, même sur un cliché tout blanc', () => {
  const opacite = Number(readFileSync(join(config.root, 'assets/css/style-enseigne.css'), 'utf8').match(/hero__visuel::before\{[^}]*opacity:([\d.]+)/)?.[1]);
  toutes((p, cas, style) => {
    if (style !== 'enseigne') return;
    const vu = '#' + [1, 3, 5].map(i => Math.round(parseInt(p.aplat!.slice(i, i + 2), 16) * opacite + 255 * (1 - opacite)).toString(16).padStart(2, '0')).join('');
    assert.ok(contraste(vu, p.sur_aplat!) >= 4.5, `${cas} : ${vu} sous ${p.sur_aplat}`);
  });
});

test('palette : tout texte se lit sur son fond, quels que soient les couleurs, le style et la palette', () => {
  const paires = [['texte_discret', 'fond_page'], ['texte_discret', 'fond_marque'], ['accent_texte', 'fond_marque'], ['etat_erreur', 'fond_page'], ['encre', 'fond_page'], ['encre', 'fond_marque'], ['encre', 'surface'], ['encre', 'creux'],
    ['sur_seconde', 'seconde'], ['texte_bouton_accent', 'bouton_accent'], ['texte_souche', 'souche'], ['texte_bouton_bloc', 'bouton_bloc'], ['sur_aplat', 'aplat'],
    ['g_encre', 'g_creux'], ['g_discret', 'g_creux'], ['g_discret', 'g_page'], ['accent_lisible', 'g_page'], ['accent_lisible', 'g_creux'], ['g_ok', 'g_creux'], ['g_alerte', 'g_creux'], ['g_erreur', 'g_creux'],
    ['menu_texte', 'menu_fond'], ['menu_discret', 'menu_fond'], ['menu_discret', 'menu_creux'], ['menu_actif_texte', 'menu_actif'], ['sur_bloc', 'bloc'], ['sur_accent', 'accent'], ['encre', 'fond_page'], ['accent_texte', 'surface']] as const;
  toutes((p, cas) => {
    for (const [cle, v] of Object.entries(p)) if (v.startsWith('#')) assert.match(v, /^#[0-9a-f]{6}$/i, `${cas} : ${cle}`);
    for (const [texte, fond] of paires) assert.ok(contraste(p[texte]!, p[fond]!) >= 4.5, `${cas} : ${texte} ${p[texte]} sur ${fond} ${p[fond]}`);
    for (const point of ['point_attente', 'point_ok', 'point_non', 'contour_champ']) assert.ok(contraste(p[point]!, p.fond_page!) >= 3, `${cas} : ${point}`);
    assert.ok(contraste(p.bouton_accent!, p.aplat!) >= 2.2, `${cas} : le bouton se perd dans l’aplat`);
    assert.ok(contraste(p.bouton_bloc!, p.bloc!) >= 2.2, `${cas} : le bouton se perd dans la section sombre`);
    assert.ok(contraste(p.menu_ok!, p.menu_fond!) >= 3, `${cas} : le point « en service » se perd dans le menu`);
    assert.ok(contraste(p.menu_repere!, p.menu_fond!) >= 2.2, `${cas} : la rubrique en cours se perd dans le menu`);
  });
});

test('palette : chacune donne un site différent, pour toute couleur', () => {
  for (const style of Object.keys(STYLES)) for (const c of COULEURS.filter(x => !['#000000', '#ffffff', '#808080'].includes(x))) {
    const vues = Object.keys(PALETTES).map(p => { const v = palette(style, c, '', '', p); return [v.g_page, v.g_surface].join(); });
    assert.equal(new Set(vues).size, vues.length, `${style} ${c}`);
  }
});

test('palette : une couleur grise ne teinte rien, un jaune assombri vire au brun et pas au kaki', () => {
  const p = palette('comptoir', '#808080');
  for (const c of ['fond_page', 'surface', 'encre', 'aplat', 'menu_fond']) assert.equal(new Set([1, 3, 5].map(i => p[c]!.slice(i, i + 2))).size, 1, c);
  const [r, v, b] = [1, 3, 5].map(i => parseInt(palette('comptoir', '#facc15').aplat!.slice(i, i + 2), 16)) as [number, number, number];
  assert.ok(r > v * 1.2 && v > b, 'brun');
});

test('palette : du blanc seulement dans Claire, et aucune teinte que les couleurs choisies n’ont pas', () => {
  const rvb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  for (const style of Object.keys(STYLES)) for (const choix of ['sombre', 'teintee']) {
    const p = palette(style, '#c79927', '', '#633c03', choix);
    for (const c of ['fond_page', 'fond_marque', 'surface', 'creux', 'encre', 'clair', 'aplat', 'seconde', 'sur_bloc', 'g_page', 'g_surface', 'g_creux', 'g_encre', 'menu_fond', 'menu_texte', 'accent']) {
      const [r, v, b] = rvb(p[c]!);
      assert.ok(r > v && v > b && r - b >= 9, `${style} ${choix} : ${c} ${p[c]} sort des ors et des bruns`);
    }
  }
  assert.equal(palette('comptoir', '#c79927', '', '', 'claire').surface, '#ffffff');
  assert.deepEqual(['sombre', 'teintee', 'claire'].map(p => palette('nuit', '#c79927', '', '', p).schema), ['dark', 'light', 'light']);
});

test('palette : absente ou inconnue, Claire', () => {
  assert.equal(valeursStyle({ couleur: '#2563eb', palette: 'sombre' }).palette, 'sombre');
  for (const p of [undefined, '', 'neon', 'constructor']) assert.equal(valeursStyle({ couleur: '#2563eb', palette: p as string }).palette, 'claire');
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
    const couleur = `#${r}${v}${b}`, { accent, sur_accent, inverse_accent } = valeursStyle({ couleur });
    assert.ok(contraste(accent!, sur_accent!) >= 4.5, couleur);
    assert.ok(contraste(sur_accent!, inverse_accent!) >= 4.5, `bouton sur ${couleur}`);
  }
});

test('menu : burger d’après la place des libellés ; un titre de 40 caractères ne déborde jamais', () => {
  const boutons = ['Demander un devis', 'Espace employés'], titre = 'Maisons, bureaux et garages à Los Santos';
  const tous = ['Services', "L'entreprise", 'Simulateur', titre, 'Recrutement', 'Avis', 'Boutique', 'Mes commandes'];
  for (const style of ['enseigne', 'nuit']) {
    assert.equal(palierMenu(style, 'Agence', ["L'entreprise", 'Avis', 'Contact'], ['Espace employés']), 1120);
    const court = palierMenu(style, 'Horizon Immobilier', ["L'entreprise", 'Nos biens', 'Avis', 'Boutique', 'Mes commandes'], boutons);
    const long = palierMenu(style, 'Horizon Immobilier de Los Santos', tous, boutons);
    assert.ok(court < long && court <= 1360, `${style} : ${court}, ${long}`);
    // le pire cas tient sous le dernier palier, titre borné compris
    assert.ok(long <= 1640, String(long));
    const css = readFileSync(join(config.root, 'assets/css/styles.css'), 'utf8');
    for (const p of PALIERS_MENU.slice(1)) assert.ok(css.includes(`(max-width:${p}px)`) && css.includes(`.entete--b${p} .menu`), String(p));
  }
});
