// ENTREPRISE — style de la vitrine, choisi une fois par projet dans site.json (« style ») : trois mises en page livrées avec le modèle.
// Les pages publiques chargent la feuille du style choisi par {{style}} (assets/css/style-<style>.css), les autres ne partent jamais.
// Calcule aussi la palette que theme.css ne peut pas calculer seul : fonds teintés, textes et états lisibles, quelles que soient les couleurs.
// Module feuille, lu par index.ts avant le premier rendu : il complète les valeurs de site.json (site.ts).
import { nuances, site } from '../socle/site.js';

// approche : espacement des lettres du nom sur l'accueil (en em, le letter-spacing de .hero__titre) ; avances : largeur des caractères
// 32 à 126 de la police, en centièmes d'em, à la graisse du titre. Les deux servent à largeurNom et se remesurent si la police change.
type Style = { nom: string; police: string; approche: number; avances: string };
const ARCHIVO = '20 29 45 59 54 97 74 25 36 36 41 64 30 33 30 30 58 58 58 58 58 58 58 58 58 58 34 34 64 64 64 61 100 71 71 72 73 67 61 80 74 29 59 70 57 85 74 78 67 78 72 67 62 73 68 96 69 68 64 34 30 34 64 51 21 56 60 55 60 57 31 59 59 26 25 55 26 87 59 60 60 60 37 54 32 59 53 77 55 53 51 39 25 39 64';
const INSTRUMENT = '19 30 47 73 65 79 77 26 45 45 44 55 28 49 28 45 68 39 56 58 62 58 62 57 60 62 28 28 55 55 55 58 87 74 65 75 76 63 59 76 72 25 42 72 59 90 72 80 67 81 67 65 67 70 74 109 71 71 63 45 45 45 55 48 35 57 62 56 62 57 37 62 62 27 27 56 27 95 62 60 62 62 39 50 41 61 54 81 60 54 52 45 23 45 55';
const HOST = '20 28 41 72 62 79 76 24 42 42 42 54 26 50 26 44 67 39 55 58 61 58 61 54 59 61 26 26 54 54 54 57 86 73 64 74 75 64 60 76 73 25 44 70 59 90 73 79 66 79 66 62 65 71 73 109 70 69 63 42 44 42 54 44 35 54 61 54 61 57 36 61 60 25 25 54 25 93 60 59 61 61 38 48 39 60 53 78 57 53 50 42 24 42 54';
export const STYLES: Record<string, Style> = {
  enseigne: { nom: 'Enseigne', police: 'archivo-latin', approche: -0.05, avances: ARCHIVO },
  comptoir: { nom: 'Comptoir', police: 'instrument-sans-latin', approche: -0.055, avances: INSTRUMENT },
  nuit: { nom: 'Nuit', police: 'host-grotesk-latin', approche: -0.065, avances: HOST },
};
export const STYLE_DEFAUT = 'enseigne';

const luminance = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .reduce((l, v, i) => l + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i]!, 0);
export function contraste(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// blanc de préférence, sinon encre, sinon noir : le premier qui se lit (4,5:1) ; l'un des trois convient toujours
export const texteSur = (couleur: string) => ['#ffffff', '#17181c', '#000000'].find(t => contraste(couleur, t) >= 4.5) ?? '#000000';

// distance perçue entre deux couleurs (OKLab) : moins de 0,15, on les confond d'un coup d'œil
export function oklab(rvb: number[]): [number, number, number] {
  const [r, v, b] = rvb.map(x => { const c = x / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * v + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * v + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * v + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const composantes = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => { const x = oklab(composantes(a)), y = oklab(composantes(b)); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
// couleur posée sous un voile opaque à `part` (0 à 1)
const voiler = (couleur: string, voile: string, part: number) => { const v = composantes(voile); return '#' + composantes(couleur).map((c, i) => Math.round(c * (1 - part) + v[i]! * part).toString(16).padStart(2, '0')).join(''); };
// même teinte, foncée ou éclaircie juste assez pour se lire sur tous ces fonds ; déjà lisible : rendue telle quelle
function lisibleSur(couleur: string, fonds: string[], mini: number, vers: string): string {
  for (let p = 0; p < 1; p += 0.05) { const c = voiler(couleur, vers, p); if (fonds.every(f => contraste(c, f) >= mini)) return c; }
  return vers;
}

// Couleur donnée par sa clarté (0 à 1), sa vivacité et sa teinte en degrés (OKLCH) : à clarté égale, un jaune et un bleu pèsent pareil à l'œil.
function ton(l: number, c: number, h: number): string {
  const a = Math.cos(h * Math.PI / 180), b = Math.sin(h * Math.PI / 180);
  for (let k = c; ; k -= 0.004) {   // hors de ce qu'un écran affiche : on retire de la vivacité, jamais de la clarté
    const [x, y] = k > 0 ? [a * k, b * k] : [0, 0];
    const L = (l + 0.3963377774 * x + 0.2158037573 * y) ** 3, M = (l - 0.1055613458 * x - 0.0638541728 * y) ** 3, S = (l - 0.0894841775 * x - 1.291485548 * y) ** 3;
    const rvb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
    if (k <= 0 || rvb.every(v => v >= -0.0005 && v <= 1.0005)) return '#' + rvb.map(v => { const s = Math.min(1, Math.max(0, v)); return Math.round((s <= 0.0031308 ? s * 12.92 : 1.055 * s ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0'); }).join('');
  }
}
const polaire = (hex: string) => { const [l, a, b] = oklab(composantes(hex)); return { l, c: Math.hypot(a, b), h: (Math.atan2(b, a) * 180 / Math.PI + 360) % 360 }; };
export const memeTeinte = (h1: number, h2: number) => { const e = Math.abs(h1 - h2) % 360; return Math.min(e, 360 - e) < 30; };
// la teinte d'une couleur, à une autre clarté : une couleur grise reste grise, une couleur éteinte ne devient pas criarde (un ton très
// sombre porte peu de couleur : éclairci, il en reprend à proportion). Un jaune assombri
// vire au kaki, éclairci au citron : sa teinte glisse vers le brun et vers le sable.
export function nuance(couleur: string, l: number, c: number): string {
  const p = polaire(couleur), jaune = p.h > 70 && p.h < 125;
  return ton(l, p.c < 0.02 ? 0 : Math.min(c, p.c * 0.8 * Math.max(1, l / p.l)), jaune ? (l < 0.55 ? 66 : 82) : p.h);
}

// Les palettes : le fond du site vient du logo, la couleur franche ne sert qu'aux boutons et aux repères (60 % de fond, 30 % de cartes, 10 % de
// couleur). Aucune teinte que le logo n'a pas ; du blanc seulement dans « Claire », pour un logo qui en porte. Une seule par projet
// (site.json, « palette »), pour la vitrine et la gestion ; l'écran de paramétrage conseille celle qui va au logo (couleurs-logo.ts).
export const PALETTES: Record<string, string> = { sombre: 'Sombre', teintee: 'Teintée', claire: 'Claire' };
export const PALETTE_DEFAUT = 'claire';
type Ton = [clarte: number, vivacite: number];
type Tons = { sombre: boolean; page: Ton; marque: Ton; surface: Ton; creux: Ton; trait: Ton; champ: Ton; discret: Ton; encre: Ton };
const TONS: Record<string, { vitrine: Tons; gestion: Tons; aplat: Ton; bloc: Ton; menu: Ton; clair: Ton }> = {
  sombre: {
    vitrine: { sombre: true, page: [0.185, 0.03], marque: [0.215, 0.036], surface: [0.24, 0.042], creux: [0.285, 0.048], trait: [0.37, 0.05], champ: [0.6, 0.05], discret: [0.79, 0.05], encre: [0.94, 0.04] },
    gestion: { sombre: true, page: [0.19, 0.024], marque: [0.21, 0.028], surface: [0.232, 0.03], creux: [0.28, 0.036], trait: [0.345, 0.038], champ: [0.6, 0.04], discret: [0.77, 0.035], encre: [0.945, 0.025] },
    aplat: [0.33, 0.078], bloc: [0.145, 0.026], menu: [0.15, 0.026], clair: [0.95, 0.045],
  },
  teintee: {
    vitrine: { sombre: false, page: [0.9, 0.032], marque: [0.865, 0.042], surface: [0.945, 0.022], creux: [0.912, 0.03], trait: [0.8, 0.045], champ: [0.56, 0.05], discret: [0.42, 0.05], encre: [0.225, 0.04] },
    gestion: { sombre: false, page: [0.922, 0.022], marque: [0.9, 0.026], surface: [0.958, 0.014], creux: [0.9, 0.026], trait: [0.835, 0.035], champ: [0.56, 0.04], discret: [0.42, 0.04], encre: [0.225, 0.035] },
    aplat: [0.28, 0.07], bloc: [0.215, 0.05], menu: [0.215, 0.045], clair: [0.945, 0.035],
  },
  claire: {
    vitrine: { sombre: false, page: [0.955, 0.005], marque: [0.925, 0.01], surface: [1, 0], creux: [0.962, 0.005], trait: [0.89, 0.01], champ: [0.6, 0.02], discret: [0.47, 0.018], encre: [0.225, 0.025] },
    gestion: { sombre: false, page: [0.968, 0.004], marque: [0.95, 0.006], surface: [1, 0], creux: [0.945, 0.007], trait: [0.89, 0.01], champ: [0.6, 0.02], discret: [0.46, 0.018], encre: [0.22, 0.025] },
    aplat: [0.27, 0.075], bloc: [0.215, 0.05], menu: [0.225, 0.055], clair: [1, 0],
  },
};
const ETATS = { clair: { erreur: '#b92525', danger: '#b92525', attente: '#e08a00', ok: '#1f9d57', non: '#d6453b' }, sombre: { erreur: '#ff9c92', danger: '#c4362c', attente: '#f0a02c', ok: '#3dbd78', non: '#f0665b' } };
const HEX = /^#[0-9a-f]{6}$/i;

// Toutes les couleurs du site, déduites de celles choisies (principale, et facultatives : secondaire, teinte du fond) et de la palette, lues par
// theme.css. Pure : l'écran de paramétrage s'en sert aussi pour son aperçu.
export function palette(style: string, couleur: string, secondaire = '', fond = '', choisie = PALETTE_DEFAUT): Record<string, string> {
  const t = TONS[choisie]!, terre = fond || couleur;   // la teinte des fonds : le ton sombre du logo quand il en a un
  // le blanc et le noir du site : les deux bouts de la teinte, pas #fff et #000
  const clair = nuance(couleur, ...t.clair), fonce = nuance(terre, 0.2, 0.035);
  const texteDe = (f: string) => [clair, fonce].find(c => contraste(c, f) >= 4.5) ?? texteSur(f);
  const visible = (c: string, f: string) => contraste(c, f) >= 2.2 && distance(c, f) >= 0.2;
  // un bouton trop proche de ce qui le porte : une autre couleur du logo, sinon la même éclaircie, sinon celle du texte
  const pose = (f: string, ...c: string[]) => [...c, ...c.map(x => nuance(x, 0.7, 0.15))].find(x => visible(x, f)) ?? texteDe(f);
  const franche = secondaire || couleur;
  const teindre = (n: Tons) => {
    const extreme = n.sombre ? '#ffffff' : '#000000', de = ([l, c]: Ton) => nuance(terre, l, c);
    const page = de(n.page), marque = de(n.marque), surface = de(n.surface), creux = de(n.creux), fonds = [page, marque, surface, creux];
    // sur un fond sombre, la couleur franche porte les boutons et les repères : la principale s'y perdrait
    const vive = n.sombre ? pose(page, franche, couleur) : couleur;
    return { ...ETATS[n.sombre ? 'sombre' : 'clair'], extreme, vive, page, marque, surface, creux, fonds, trait: de(n.trait), champ: lisibleSur(de(n.champ), fonds, 3, extreme),
      encre: lisibleSur(nuance(n.sombre ? couleur : terre, ...n.encre), fonds, 7, extreme), discret: lisibleSur(nuance(n.sombre ? couleur : terre, ...n.discret), fonds, 4.5, extreme),
      // la principale en texte, y compris sur sa propre teinte (25 % au plus)
      accent: lisibleSur(n.sombre ? vive : nuances(couleur).couleur_sombre, [...fonds, ...fonds.map(f => voiler(f, vive, 0.25))], 4.5, extreme) };
  };
  const v = teindre(style === 'nuit' ? TONS.sombre!.vitrine : t.vitrine), g = teindre(t.gestion), nuit = v.extreme === '#ffffff';
  const aplat = nuance(terre, ...(nuit ? TONS.sombre!.aplat : t.aplat)), bloc = nuance(terre, ...(nuit ? TONS.sombre!.bloc : t.bloc)), menu = nuance(terre, ...t.menu);
  const bouton = nuit ? v.vive : franche, surAplat = pose(aplat, franche, couleur), surBloc = pose(bloc, franche, couleur);
  const confondu = distance(bouton, v.danger) < 0.15;   // boutons rouges : « Annuler » se distingue alors par son contour
  const erreur = lisibleSur(v.erreur, v.fonds, 4.5, v.extreme), point = (c: string) => lisibleSur(c, v.fonds, 3, v.extreme);
  const etat = (c: string) => lisibleSur(c, [...g.fonds, ...g.fonds.map(f => voiler(f, c, 0.12))], 4.5, g.extreme);   // aussi sur sa propre teinte (--ok-soft…)
  const menuCreux = voiler(menu, clair, 0.1), repere = pose(menu, franche, couleur);
  return {
    palette: choisie, schema: g.extreme === '#ffffff' ? 'dark' : 'light', schema_vitrine: nuit ? 'dark' : 'light', clair, clair_rvb: composantes(clair).join(','), fonce,
    accent: g.vive, accent_rvb: composantes(g.vive).join(','), accent_sombre: nuances(g.vive).couleur_sombre, accent_lisible: g.accent, sur_accent: texteDe(g.vive), inverse_accent: texteDe(texteDe(g.vive)),
    aplat, sur_aplat: texteDe(aplat), bloc, bloc_rvb: composantes(bloc).join(','), sur_bloc: texteDe(bloc),
    seconde: bouton, sur_seconde: texteDe(bouton), trait_seconde: contraste(bouton, v.page) < 1.6 ? v.discret : 'transparent',
    bouton_accent: surAplat, texte_bouton_accent: texteDe(surAplat), bouton_bloc: surBloc, texte_bouton_bloc: texteDe(surBloc), souche: bouton, texte_souche: texteDe(bouton),
    teinte: terre, fond_page: v.page, fond_marque: v.marque, surface: v.surface, creux: v.creux, encre: v.encre, trait: v.trait, contour_champ: v.champ, texte_discret: v.discret, accent_texte: v.accent,
    etat_erreur: erreur, danger_fond: confondu ? 'transparent' : v.danger, danger_texte: confondu ? erreur : '#ffffff', danger_trait: confondu ? erreur : 'transparent',
    point_attente: point(v.attente), point_ok: point(v.ok), point_non: point(v.non),
    g_page: g.page, g_surface: g.surface, g_creux: g.creux, g_encre: g.encre, g_discret: g.discret, g_trait: g.trait,
    g_ok: etat(g.extreme === '#ffffff' ? '#6fcf97' : '#166b39'), g_alerte: etat(g.extreme === '#ffffff' ? '#e8b04a' : '#8a5200'), g_erreur: etat(g.erreur),
    menu_fond: menu, menu_texte: clair, menu_discret: lisibleSur(voiler(clair, menu, 0.32), [menu, menuCreux], 4.5, clair), menu_creux: menuCreux, menu_trait: voiler(menu, clair, 0.16),
    menu_ok: lisibleSur('#3dbd78', [menu, menuCreux], 3, clair), menu_repere: repere, menu_actif: voiler(menu, clair, 0.14), menu_actif_texte: lisibleSur(repere, [voiler(menu, clair, 0.14)], 4.5, clair),
  };
}

// Le nom de l'entreprise remplit la largeur de l'accueil, qu'il ait 3 ou 50 lettres. La feuille du style calcule sa taille d'après la
// ligne la plus longue s'il est écrit sur 1, 2 ou 3 lignes (--l1, --l2, --l3, en em) : rien à mesurer dans le navigateur, rien ne saute.
export function largeurNom(nom: string, { approche, avances }: Pick<Style, 'approche' | 'avances'>): string {
  const table = avances.split(' ').map(Number);
  const large = (t: string) => [...t.normalize('NFD').replace(/\p{M}/gu, '')].reduce((l, c) => l + (table[c.codePointAt(0)! - 32] ?? 70) / 100 + approche, 0);
  const mots = nom.trim().split(/\s+/).map(large), espace = large(' ');
  // plus petite largeur où les mots tiennent sur n lignes : celle que trouve aussi le navigateur en coupant au fil du texte
  const lignes = (max: number) => { let n = 1, l = -espace; for (const m of mots) { if (l + espace + m > max + 1e-9) { n++; l = m; } else l += espace + m; } return n; };
  const suites = mots.flatMap((_, i) => mots.slice(i).map((_m, k) => mots.slice(i, i + k + 1).reduce((t, m) => t + m + espace, -espace))).sort((a, b) => a - b);
  const mini = Math.max(...mots);
  return [1, 2, 3].map(n => `--l${n}:${(suites.find(l => l >= mini - 1e-9 && lignes(l) <= n)! * 1.02).toFixed(2)}`).join(';');
}

// Menu horizontal de la vitrine (Enseigne, Nuit) : largeur d'écran jusqu'à laquelle il reste en burger, d'après la place que prennent le nom
// (sur deux lignes au plus), les liens et les boutons. Chaque palier a sa règle « entete--b<palier> » dans styles.css ; 1120 : règle de base.
export const PALIERS_MENU = [1120, 1260, 1360, 1500, 1640, 1760];
export function palierMenu(style: string, nom: string, liens: string[], boutons: string[]): number {
  const { avances } = STYLES[style]!, nuit = style === 'nuit';
  // largeur en px à 16 px sur une ligne (l1) ou deux (l2) ; les avances, prises à la graisse des titres, comptent large
  const px = (t: string, l: 1 | 2 = 1) => Number(new RegExp(`--l${l}:([\\d.]+)`).exec(largeurNom(t, { approche: 0, avances }))![1]) * 16;
  const marque = Math.min(nuit ? 270 : 260, 54 + px(nom, 2));   // logo et écart compris ; bornes de .marque
  const tient = (ecran: number) => {
    const serre = ecran <= 1300, marge = Math.min(nuit ? 44 : 36, ecran * (nuit ? 0.026 : 0.022));
    const elements = [...liens.map(t => Math.min(192, px(t))), ...boutons.map(t => px(t) + (serre ? 26 : 36))];   // 192 : .menu__catalogue
    const menu = elements.reduce((a, b) => a + b, 0) + (elements.length - 1) * (serre ? 14 : 22);
    return marque + 24 + menu + 2 * marge <= ecran - 17;   // 17 : barre de défilement
  };
  // juste au-dessus du palier, et à 1 301 px où l'écart entre les liens s'élargit
  return PALIERS_MENU.find(p => tient(p + 1) && (p >= 1300 || tient(1301))) ?? PALIERS_MENU.at(-1)!;
}

// valeurs ajoutées à celles de site.json ; style absent ou inconnu : Enseigne, signalé dans les journaux, jamais un site sans feuille
export function valeursStyle(s: Record<string, string>): Record<string, string> {
  if (s.style && !Object.hasOwn(STYLES, s.style)) console.warn(`site.json : style inconnu « ${s.style} » (connus : ${Object.keys(STYLES).join(', ')}), ${STYLE_DEFAUT} utilisé`);
  const style = s.style && Object.hasOwn(STYLES, s.style) ? s.style : STYLE_DEFAUT;
  // insérées telles quelles dans les feuilles : jamais autre chose qu'une couleur
  const [secondaire, fond] = ['couleur_secondaire', 'couleur_fond'].map(c => { if (s[c] && !HEX.test(s[c]!)) console.warn(`site.json : « ${c} » doit être une couleur du type #3e7bfa, ignorée`); return HEX.test(s[c] ?? '') ? s[c]! : ''; });
  const choisie = s.palette && Object.hasOwn(PALETTES, s.palette) ? s.palette : PALETTE_DEFAUT;
  if (s.palette && s.palette !== choisie) console.warn(`site.json : palette inconnue « ${s.palette} » (connues : ${Object.keys(PALETTES).join(', ')}), ${PALETTE_DEFAUT} utilisée`);
  const valeurs = { style, police_style: STYLES[style]!.police, largeur_nom: largeurNom(s.nom ?? '', STYLES[style]!), ...palette(style, s.couleur!, secondaire, fond, choisie) };
  const ecrasees = Object.keys(valeurs).filter(c => c !== 'style' && c !== 'palette' && Object.hasOwn(s, c));   // deux choix du site, pas des valeurs calculées
  if (ecrasees.length) console.warn(`site.json : ${ecrasees.join(', ')} : clé réservée (calculée par le site), valeur remplacée`);
  return valeurs;
}
Object.assign(site, valeursStyle(site));
