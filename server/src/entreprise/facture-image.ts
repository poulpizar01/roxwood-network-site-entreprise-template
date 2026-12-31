// ENTREPRISE — le document d'une facture ou d'un devis, dessiné par le serveur (SVG → PNG) : seul modèle de l'aperçu, de la copie en
// image et de tout ce qui part sur Discord. Jamais une image envoyée par un navigateur : un client pourrait la falsifier.
// Couleurs : celles de theme.css. Police : ./documents/polices (.ttf seulement).
import { join } from 'node:path';
import type { Facture } from '../generated/prisma/client.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { renderFile, site } from '../socle/site.js';
import { devisExpire } from './devis.js';
import { logoReduit } from './routes/apparence.js';

process.env.FONTCONFIG_FILE = join(config.root, 'server/src/entreprise/documents/polices/polices.conf');   // lu au premier texte dessiné
const { default: sharp } = await import('sharp');

// { nom: valeur } des variables de theme.css, var() suivis (commentaires retirés : « --x : … » y avalerait la variable suivante) ; une variable absente ou d'une forme que le SVG ne lit pas prend le défaut
function couleursDuTheme() {
  const variables = new Map([...renderFile(join(config.root, 'theme.css')).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)].map(m => [m[1], m[2].trim()]));
  const lire = (nom: string, defaut: string, tours = 5): string => {
    const v = variables.get(nom) ?? '';
    const renvoi = /^var\(--([\w-]+)\)$/.exec(v);
    if (renvoi && tours) return lire(renvoi[1], defaut, tours - 1);
    return /^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s/]+\))$/i.test(v) ? v : defaut;
  };
  return {
    fond: lire('bg2', '#ffffff'), encre: lire('ink', '#16181d'), discret: lire('ink2', '#5d6068'), filet: lire('line', 'rgba(22,24,29,.12)'), accent: lire('accent', site.couleur),
    ok: [lire('ok-soft', 'rgba(23,112,60,.12)'), lire('ok-texte', lire('ok', '#17703c'))], off: [lire('erreur-soft', 'rgba(198,40,40,.1)'), lire('erreur', '#c62828')],
    or: [lire('accent-soft', `rgba(${site.couleur_rvb},.18)`), lire('accent-dark', site.couleur_sombre)], alerte: [lire('alerte-soft', 'rgba(138,82,0,.12)'), lire('alerte', '#8a5200')],
  };
}
type Ton = 'ok' | 'off' | 'or' | 'alerte';
const STATUTS: Record<string, [string, Ton]> = {   // mêmes libellés que la liste (gestion/facturation.js, STATUTS_PAIEMENT)
  UNPAID: ['Non payée', 'off'], PAID: ['Payée', 'ok'], PAYEE: ['Payée', 'ok'], EN_ATTENTE: ['En attente', 'or'], ANNULEE: ['Annulée', 'off'], A_REMBOURSER: ['À rembourser', 'alerte'],
  DEVIS_EN_ATTENTE: ['En attente d’accord', 'or'], COMMANDE: ['Commandé', 'ok'], REFUSE: ['Refusé', 'off'], EXPIRE: ['Expiré', 'off'],
};

const argent = (v: unknown) => { const n = Math.round(Number(v) || 0); return `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}\u00a0$`; };
// un jour saisi sans heure est enregistré à minuit UTC : à l'heure de Paris, il s'afficherait « 01:00 »
const date = (d: Date) => d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', ...(d.getTime() % 86_400_000 === 0 ? {} : { timeStyle: 'short' }) });
// texte saisi : sur une ligne, sans caractère interdit en XML (il ferait échouer tout le dessin) ni émoji (absent de la police)
const net = (v: unknown) => String(v ?? '').replace(/[\p{Cc}\p{Cs}\ufffe\uffff\s]+/gu, m => (m.includes('\u00a0') ? '\u00a0' : ' ')).replace(/\p{Extended_Pictographic}\ufe0f?/gu, '').trim().slice(0, 500);
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function largeur(texte: string, taille: number, gras: boolean): Promise<number> {
  if (!texte.trim()) return 0;
  const precision = texte.length * taille > 2500 ? 1 : 10;   // le moteur de texte refuse une surface de plus de 32 767 px
  return ((await sharp({ text: { text: esc(texte), font: `sans-serif ${gras ? 'Bold ' : ''}${taille}`, dpi: 72 * precision } }).metadata()).width ?? 0) / precision;
}
// texte coupé en lignes qui tiennent dans `max` ; un mot trop long (sans espace) est coupé lui aussi
async function enLignes(texte: string, max: number, taille: number, gras = false): Promise<string[]> {
  if (texte.length * taille <= max || await largeur(texte, taille, gras) <= max) return [texte];
  const lignes: string[] = [];
  let ligne = '';
  for (const mot of texte.split(' ')) {
    let reste = mot;
    if (ligne && await largeur(`${ligne} ${reste}`, taille, gras) <= max) { ligne += ` ${reste}`; continue; }
    if (ligne) lignes.push(ligne);
    for (let l = await largeur(reste, taille, gras); l > max; l = await largeur(reste, taille, gras)) {
      const lettres = [...reste], n = Math.max(1, Math.floor(lettres.length * max / l * 0.9));
      lignes.push(lettres.slice(0, n).join('')); reste = lettres.slice(n).join('');
    }
    ligne = reste;
  }
  if (ligne) lignes.push(ligne);
  return lignes;
}

// d'où vient le document : ce que le bot ou la saisie en a gardé
async function provenance(f: Facture): Promise<string> {
  const d = (f.details ?? {}) as Record<string, unknown>;
  if (f.source === 'order') return d.confirmed ? 'Confirmée' : '';
  if (f.source === 'boutique') return d.commandeId ? `Commande n° ${String(Number(d.commandeId)).padStart(4, '0')} de la boutique` : 'Boutique';
  if (f.source === 'monitoring') return `${net(d.playerName) || 'Joueur inconnu'}${net(d.description) && ` · « ${net(d.description)} »`}`;
  const auteur = f.compteId === null ? null : await prisma.compte.findUnique({ where: { id: f.compteId }, select: { nom: true, pseudo: true } });
  return `Saisie à la main${auteur ? ` par ${net(auteur.nom ? `${auteur.nom} (@${auteur.pseudo})` : `@${auteur.pseudo}`)}` : ''}`;
}

// `etroit` : même document sur la largeur d'un téléphone (aperçu), où celui de 600 px serait illisible une fois réduit
// un seul dessin à la fois : des aperçus simultanés se cumuleraient en mémoire (même principe que socle/images.ts)
let file: Promise<unknown> = Promise.resolve();
export function imageDocument(f: Facture, etroit = false): Promise<Buffer> {
  const tour = file.then(() => dessiner(f, etroit));
  file = tour.catch(() => {});
  return tour;
}
async function dessiner(f: Facture, etroit: boolean): Promise<Buffer> {
  const c = couleursDuTheme(), devis = f.nature === 'devis';
  const L = etroit ? 340 : 600, marge = etroit ? 24 : 44, D = L - marge, utile = L - 2 * marge;
  const corps: string[] = [];
  let y = marge;
  type Style = { t?: number; gras?: boolean | 600; c?: string; droite?: boolean; espace?: number };
  const ecrire = (texte: string, x: number, base: number, { t = 14, gras = false, c: couleur = c.encre, droite = false, espace = 0 }: Style = {}) =>
    corps.push(`<text x="${x}" y="${base}" font-size="${t}" font-weight="${gras === 600 ? 600 : gras ? 700 : 400}" fill="${couleur}"${droite ? ' text-anchor="end"' : ''}${espace ? ` letter-spacing="${espace}"` : ''}>${esc(texte)}</text>`);
  const trait = (h: number, couleur: string, epais = 1, x = marge, plus = '') => corps.push(`<path d="M${x} ${h}H${D}" stroke="${couleur}" stroke-width="${epais}"${plus}/>`);
  const petit = (texte: string, x: number, base: number, droite = false) => ecrire(texte.toUpperCase(), x, base, { t: 12, c: c.discret, droite, espace: 0.7 });
  const paragraphe = async (texte: string, max: number, base: number, interligne: number, style: Style, x = marge) => {
    const lignes = await enLignes(texte, max, style.t ?? 14, !!style.gras);
    lignes.forEach((l, i) => ecrire(l, x, base + i * interligne, style));
    return (lignes.length - 1) * interligne;
  };

  // en-tête : marque à gauche ; nature, numéro et dates à droite (dessous sur téléphone)
  const logo = (await sharp(await logoReduit()).resize(132, 132, { fit: 'cover' }).png().toBuffer()).toString('base64');
  corps.push(`<clipPath id="logo"><rect x="${marge}" y="${y}" width="44" height="44" rx="10"/></clipPath><image href="data:image/png;base64,${logo}" x="${marge}" y="${y}" width="44" height="44" clip-path="url(#logo)"/>`);
  const nom = await enLignes(net(site.nom), etroit ? utile - 56 : 210, 16, true);
  nom.forEach((l, i) => ecrire(l, marge + 56, y + 28 - (nom.length - 1) * 10 + i * 20, { t: 16, gras: true }));
  const refX = etroit ? marge : D, droite = !etroit;
  if (etroit) y += 62;
  petit(devis ? 'Devis' : f.avoirDeId ? 'Avoir' : 'Facture', refX, y + 12, droite);
  y += await paragraphe(net(f.numeroFacture) || `N° ${f.id}`, etroit ? utile : 240, y + 38, 27, { t: 24, gras: true, droite }, refX);
  const dates = [date(f.dateFacture), f.dateEcheance ? `${devis ? 'valable jusqu’au' : 'échéance'} ${date(f.dateEcheance)}` : ''].filter(Boolean).join(' · ');
  y += await paragraphe(dates, etroit ? utile : 300, y + 59, 18, { t: 13, c: c.discret, droite }, refX);
  y += 86;
  corps.push(`<linearGradient id="filet"><stop offset="0" stop-color="${c.accent}"/><stop offset=".85" stop-color="${c.accent}" stop-opacity="0"/></linearGradient><rect x="${marge}" y="${y}" width="${utile}" height="4" rx="2" fill="url(#filet)"/>`);
  y += 28;

  // client et statut
  petit('Client', marge, y + 12);
  const bas = await paragraphe(net(f.clientNom) || 'Client inconnu', etroit ? utile : utile * 0.62, y + 37, 22, { t: 16, gras: true });
  const code = devis ? (devisExpire(f) ? 'EXPIRE' : f.statutPaiement === 'EN_ATTENTE' ? 'DEVIS_EN_ATTENTE' : f.statutPaiement) : f.statutPaiement;
  const [libelle, ton] = STATUTS[code] ?? [net(code) || '—', 'or' as Ton];
  const texteStatut = `•  ${libelle.toUpperCase()}`, lStatut = await largeur(texteStatut, 12, true) + texteStatut.length * 0.5 + 20;
  if (etroit) y += bas + 60;
  petit('Statut', refX, y + 12, droite);
  corps.push(`<rect x="${etroit ? marge : D - lStatut}" y="${y + 20}" width="${lStatut}" height="25" rx="12.5" fill="${c[ton][0]}"/>`);
  ecrire(texteStatut, (etroit ? marge : D - lStatut) + 10, y + 37, { t: 12, gras: 600, c: c[ton][1], espace: 0.5 });
  y += (etroit ? 0 : bas) + 72;

  // articles
  const brut = (f.details as { articles?: unknown } | null)?.articles;
  const articles = (Array.isArray(brut) ? brut : []) as { name?: unknown; quantity?: unknown; unitPrice?: unknown }[];
  if (articles.length) {
    if (!etroit) { petit('Article', marge + 6, y + 12); petit('Qté', 326, y + 12, true); petit('Prix unitaire', 446, y + 12, true); petit('Montant', D - 6, y + 12, true); y += 24; }
    trait(y, c.filet);
    for (const a of articles) {
      const montant = argent(Number(a?.quantity) * Number(a?.unitPrice));
      if (etroit) {
        y += await paragraphe(net(a?.name), utile, y + 24, 19, {});
        ecrire(`${net(a?.quantity)} × ${argent(a?.unitPrice)}`, marge, y + 44, { t: 13, c: c.discret });
        ecrire(montant, D, y + 44, { droite: true });
        y += 57;
      } else {
        ecrire(net(a?.quantity), 326, y + 26, { droite: true }); ecrire(argent(a?.unitPrice), 446, y + 26, { droite: true }); ecrire(montant, D - 6, y + 26, { droite: true });
        y += await paragraphe(net(a?.name), 230, y + 26, 20, {}, marge + 6) + 42;
      }
      trait(y, c.filet);
    }
    y += 24;
  }

  // totaux ; une facture en jeu n'a qu'un total, sans détail
  const gauche = etroit ? marge : D - 260;
  const ligne = (texte: string, montant: number) => { ecrire(texte, gauche, y + 20, { t: 15, c: c.discret }); ecrire(argent(montant), D, y + 20, { t: 15, c: c.discret, droite: true }); y += 32; };
  if (f.source !== 'monitoring') { ligne('Sous-total', f.sousTotal); ligne('Livraison', f.livraison); if (f.reduction) ligne('Réduction', -f.reduction); y += 10; }
  trait(y, c.encre, 2, gauche);
  ecrire('Total', gauche, y + 35, { t: 21, gras: true }); ecrire(argent(f.total), D, y + 35, { t: 21, gras: true, droite: true });
  y += 48;

  // RIB où verser l'argent
  const rib = devis ? '' : net(f.rib);
  if (rib) {
    const lignes = await enLignes(/^\d+$/.test(rib) ? rib.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') : rib, utile - 118, 18, true);
    const l = Math.min(utile, Math.max(250, 118 + Math.max(...await Promise.all(lignes.map(t => largeur(t, 18, true)))))), h = 56 + (lignes.length - 1) * 24;
    y += 26;
    corps.push(`<rect x="${marge + 1}" y="${y + 1}" width="${l - 2}" height="${h - 2}" rx="10" fill="none" stroke="${c.accent}" stroke-width="2"/><path transform="translate(${marge + 18} ${y + h / 2 - 13}) scale(1.083)" fill="${c.accent}" d="M12 2 2 7.5V9h20V7.5zM4 10.5h3V18H4zM8.7 10.5h2.6V18H8.7zM12.7 10.5h2.6V18h-2.6zM17 10.5h3V18h-3zM2.5 19.5h19V22h-19z"/>`);
    ecrire('RIB :', marge + 58, y + 34, { t: 18 });
    lignes.forEach((t, i) => ecrire(t, marge + 104, y + 34 + i * 24, { t: 18, gras: true }));
    y += h;
  }

  const note = await provenance(f);
  if (note) {
    if (!rib) { y += 28; trait(y, c.filet, 1, marge, ' stroke-dasharray="4 3"'); }
    y += await paragraphe(note, utile, y + (rib ? 34 : 28), 20, { t: 13, c: c.discret }) + (rib ? 38 : 32);
  }
  const H = Math.ceil(y + marge - 4);
  // double définition ; simple pour un document très long (mémoire du dessin)
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${H}" font-family="sans-serif"><rect width="${L}" height="${H}" fill="${c.fond}"/>${corps.join('')}</svg>`), { density: H > 5000 ? 72 : 144 }).png().toBuffer();
}
