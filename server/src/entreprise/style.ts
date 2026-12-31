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

// teinte de `couleur` à la clarté `l` et à la vivacité `c` au plus (OKLCH) : une couleur grise reste grise, une vive ne devient pas criarde.
// Mêler la couleur à du blanc donnerait un gris sale dès qu'elle est foncée.
export function nuance(couleur: string, l: number, c: number): string {
  const [, a, b] = oklab(composantes(couleur)), vive = Math.hypot(a, b), dose = vive < 0.01 ? 0 : Math.min(c, vive * 0.6) / vive;
  for (let k = dose; ; k -= dose / 20) {   // hors de ce qu'un écran affiche : on retire de la vivacité, jamais de la clarté
    const [x, y] = k > 0 ? [a * k, b * k] : [0, 0];
    const L = (l + 0.3963377774 * x + 0.2158037573 * y) ** 3, M = (l - 0.1055613458 * x - 0.0638541728 * y) ** 3, S = (l - 0.0894841775 * x - 1.291485548 * y) ** 3;
    const rvb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
    if (k <= 0 || rvb.every(v => v >= -0.0005 && v <= 1.0005)) return '#' + rvb.map(v => { const s = Math.min(1, Math.max(0, v)); return Math.round((s <= 0.0031308 ? s * 12.92 : 1.055 * s ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0'); }).join('');
  }
}

// Ce que chaque style tire de la teinte du fond : [clarté, vivacité au plus]. page et marque : fonds de page ; surface : cartes et champs ;
// creux : cases posées sur une carte ; bloc : grande section sombre. Puis les états, ajustés plus bas pour se lire dessus.
type Ton = [number, number];
type Tons = { page: Ton; marque: Ton; surface: Ton; creux: Ton; encre: Ton; discret: Ton; trait: Ton; champ: Ton; bloc: Ton; extreme: string; erreur: string; danger: string; attente: string; ok: string; non: string };
const CLAIR = { surface: [0.988, 0.012], creux: [0.955, 0.03], encre: [0.23, 0.045], discret: [0.46, 0.045], trait: [0.86, 0.04], champ: [0.58, 0.05], bloc: [0.28, 0.07], extreme: '#000000', erreur: '#b92525', danger: '#b92525', attente: '#e08a00', ok: '#1f9d57', non: '#d6453b' } satisfies Partial<Tons>;
const TONS: Record<string, Tons> = {
  enseigne: { ...CLAIR, page: [0.965, 0.03], marque: [0.92, 0.055] },
  comptoir: { ...CLAIR, page: [0.925, 0.055], marque: [0.875, 0.08] },
  nuit: { page: [0.18, 0.035], marque: [0.225, 0.055], surface: [0.25, 0.04], creux: [0.3, 0.045], encre: [0.97, 0.012], discret: [0.83, 0.03], trait: [0.42, 0.045], champ: [0.6, 0.045], bloc: [0.13, 0.03], extreme: '#ffffff', erreur: '#ff9c92', danger: '#c4362c', attente: '#f0a02c', ok: '#3dbd78', non: '#f0665b' },
};
const HEX = /^#[0-9a-f]{6}$/i;

// fonds clairs de la gestion (--bg2, --bg et --bg3 de theme.css) ; --accent-dark y sert de texte, parfois sur une teinte de l'accent
const FONDS_GESTION = ['#ffffff', '#f7f6f3', '#eeece7'], TEINTE_MAX = 0.25;

// Toutes les couleurs déduites des trois choisies (principale, et facultatives : secondaire, teinte du fond), lues par theme.css.
// Pure : l'écran de paramétrage s'en sert aussi pour son aperçu.
export function palette(style: string, couleur: string, secondaire = '', fond = ''): Record<string, string> {
  const n = TONS[style]!, sur = texteSur(couleur), seconde = secondaire || couleur, teinte = fond || couleur;
  // Enseigne reste blanc tant qu'aucune teinte n'est choisie ; les deux autres styles teintent leur fond avec la principale
  const blanc = style === 'enseigne' && !fond, ton = (t: Ton) => nuance(teinte, ...t);
  const page = blanc ? '#ffffff' : ton(n.page), marque = blanc ? ton(n.creux) : ton(n.marque), surface = ton(n.surface), creux = ton(n.creux);
  const fonds = [page, surface, creux], discret = lisibleSur(ton(n.discret), [...fonds, marque], 4.5, n.extreme), erreur = lisibleSur(n.erreur, fonds, 4.5, n.extreme);
  // sur un aplat de la principale, le bouton prend la secondaire si elle s'en détache, sinon le blanc ou l'encre du texte
  const detache = !!secondaire && distance(secondaire, couleur) >= 0.25;
  const confondu = distance(seconde, n.danger) < 0.15;   // boutons rouges : « Annuler » se distingue alors par son contour
  return {
    accent_lisible: lisibleSur(nuances(couleur).couleur_sombre, [...FONDS_GESTION, voiler(FONDS_GESTION[2]!, couleur, TEINTE_MAX)], 4.5, '#000000'),
    sur_accent: sur, inverse_accent: sur === '#ffffff' ? couleur : '#ffffff',
    seconde, sur_seconde: texteSur(seconde), trait_seconde: contraste(seconde, page) < 1.6 ? discret : 'transparent',
    bouton_accent: detache ? secondaire : sur, texte_bouton_accent: detache ? texteSur(secondaire) : sur === '#ffffff' ? couleur : '#ffffff',
    souche: secondaire || '#ffffff', texte_souche: secondaire ? texteSur(secondaire) : '#14161a',
    teinte, fond_page: page, fond_marque: marque, accent_texte: lisibleSur(nuances(couleur).couleur_sombre, [...fonds, marque], 4.5, n.extreme), texte_discret: discret,
    surface, creux, encre: ton(n.encre), trait: ton(n.trait), contour_champ: lisibleSur(ton(n.champ), fonds, 3, n.extreme), bloc: ton(n.bloc), bloc_rvb: composantes(ton(n.bloc)).join(','),
    etat_erreur: erreur, danger_fond: confondu ? 'transparent' : n.danger, danger_texte: confondu ? erreur : '#ffffff', danger_trait: confondu ? erreur : 'transparent',
    point_attente: lisibleSur(n.attente, fonds, 3, n.extreme), point_ok: lisibleSur(n.ok, fonds, 3, n.extreme), point_non: lisibleSur(n.non, fonds, 3, n.extreme),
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

// valeurs ajoutées à celles de site.json ; style absent ou inconnu : Enseigne, signalé dans les journaux, jamais un site sans feuille
export function valeursStyle(s: Record<string, string>): Record<string, string> {
  if (s.style && !Object.hasOwn(STYLES, s.style)) console.warn(`site.json : style inconnu « ${s.style} » (connus : ${Object.keys(STYLES).join(', ')}), ${STYLE_DEFAUT} utilisé`);
  const style = s.style && Object.hasOwn(STYLES, s.style) ? s.style : STYLE_DEFAUT;
  // insérées telles quelles dans les feuilles : jamais autre chose qu'une couleur
  const [secondaire, fond] = ['couleur_secondaire', 'couleur_fond'].map(c => { if (s[c] && !HEX.test(s[c]!)) console.warn(`site.json : « ${c} » doit être une couleur du type #3e7bfa, ignorée`); return HEX.test(s[c] ?? '') ? s[c]! : ''; });
  const valeurs = { style, police_style: STYLES[style]!.police, largeur_nom: largeurNom(s.nom ?? '', STYLES[style]!), ...palette(style, s.couleur!, secondaire, fond) };
  const ecrasees = Object.keys(valeurs).filter(c => c !== 'style' && Object.hasOwn(s, c));   // « style » est le choix du site, pas une valeur calculée
  if (ecrasees.length) console.warn(`site.json : ${ecrasees.join(', ')} : clé réservée (calculée par le site), valeur remplacée`);
  return valeurs;
}
Object.assign(site, valeursStyle(site));
