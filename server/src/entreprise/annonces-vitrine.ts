// ENTREPRISE — annonces (module « annonces ») côté public : catalogue filtré, page d'une annonce et section de l'accueil, écrits dans
// le HTML envoyé (rien ne saute à l'affichage, et une adresse filtrée se partage). Fonctions pures (testées) : la lecture en base est
// dans annonces.ts, les routes dans routes/accueil-public.ts. Filtres dans l'adresse : assets/js/annonces.js.
import { carteAnnonce, type AnnonceLue, type DetailLu, type ReglagesLus } from './annonces.js';

const { esc, prixHtml, caracs, valeur, reponses, concerne, vignette } = carteAnnonce;
const PAR_PAGE = 24;
export type AnnoncePublique = AnnonceLue & { id: number; aLaUne: boolean; photoGrande?: string | null };
export type Catalogue = ReglagesLus & { titre: string; phrase: string };
type Filtres = Record<string, unknown>;

const fleche = (d: string) => `<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const RETOUR = fleche('M19 12H5M11 6l-6 6 6 6');
// loyers ramenés au jour pour se comparer ; sans filtre « À louer », le prix de vente d'abord ; prix sur demande en dernier
const JOURS: Record<string, number> = { jour: 1, semaine: 7, mois: 30 };
const montant = (a: AnnoncePublique, location: boolean) => (location || a.offre === 'location' ? a.prixLoyer && a.prixLoyer / JOURS[a.periode]! : a.prixVente) || Infinity;

// ne garde de l'adresse que ce qui existe : une rubrique supprimée, un détail qui ne concerne pas la rubrique choisie sont ignorés
export function lireFiltres(R: Catalogue, q: Filtres) {
  const texte = (v: unknown) => (typeof v === 'string' ? v : '');
  const rubrique = R.rubriques.find(r => String(r.id) === q.rubrique)?.id ?? null;
  const offre = R.location ? ['vente', 'location'].find(o => o === q.offre) ?? '' : '';
  const details = R.details.filter(d => d.dansFiltres && (rubrique === null || !d.rubriqueIds.length || d.rubriqueIds.includes(rubrique)))
    .map(d => { const v = texte(q[`d${d.id}`]); return { d, v: d.type === 'choix' ? (d.choix.includes(v) ? v : '') : d.type === 'ouinon' ? (v === '1' ? v : '') : /^\d{1,10}$/.test(v) ? v : '' }; });
  return { rubrique, offre, details, tri: q.tri === 'prix' ? 'prix' : '', actifs: rubrique !== null || !!offre || details.some(x => x.v) || q.tri === 'prix' };
}
type FiltresLus = ReturnType<typeof lireFiltres>;
export function filtrer(liste: AnnoncePublique[], f: FiltresLus): AnnoncePublique[] {
  const convient = (d: DetailLu, v: string, a: AnnoncePublique) => !v || (concerne(d, a) && (d.type === 'choix' ? reponses(d, a).includes(v) : d.type === 'ouinon' ? a.valeurs[d.id] === true : typeof a.valeurs[d.id] === 'number' && a.valeurs[d.id] as number >= Number(v)));
  const l = liste.filter(a => (f.rubrique === null || a.rubriqueId === f.rubrique) && (!f.offre || a.offre === f.offre || a.offre === 'deux') && f.details.every(({ d, v }) => convient(d, v, a)));
  if (!f.tri) return l;
  const m = new Map(l.map(a => [a, montant(a, f.offre === 'location')]));
  return l.sort((x, y) => { const p = m.get(x)!, q = m.get(y)!; return p === q ? 0 : p - q; });   // Infinity - Infinity vaut NaN
}

const liste = (nom: string, titre: string, tous: string, options: [string, string][], v: string) => `<select class="an-choix" data-filtre="${nom}" aria-label="${esc(titre)}"><option value="">${esc(tous)}</option>${options.map(([k, t]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
function outils(R: Catalogue, annonces: AnnoncePublique[], f: FiltresLus, total: number): string {
  const rubriques = R.rubriques.length ? `<div class="bq-filtres" role="group" aria-label="Rubriques">${[{ id: null, nom: 'Tout' }, ...R.rubriques].map(r => `<button type="button" class="bq-filtre" data-filtre="rubrique" value="${r.id ?? ''}" aria-pressed="${f.rubrique === r.id}">${esc(r.nom)}</button>`).join('')}</div>` : '';
  const details = f.details.map(({ d, v }) => {
    const nom = `d${d.id}`;
    if (d.type === 'ouinon') return `<button type="button" class="bq-filtre" data-filtre="${nom}" data-bascule value="1" aria-pressed="${!!v}">${esc(d.nom)}</button>`;
    // un nombre se choisit parmi ceux des annonces en ligne ; celui de l'adresse reste proposé même si l'annonce a disparu
    const nombres = d.type === 'nombre' ? [...new Set([...annonces.filter(a => concerne(d, a)).map(a => a.valeurs[d.id]).filter((n): n is number => typeof n === 'number' && n > 0), ...(v ? [Number(v)] : [])])].sort((x, y) => x - y) : [];
    const options: [string, string][] = d.type === 'choix' ? d.choix.map(c => [c, c]) : nombres.map(n => [String(n), `${carteAnnonce.milliers(n)}${d.unite ? ` ${d.unite}` : ''} ou plus`]);
    return options.length ? liste(nom, d.nom, d.nom, options, v) : '';
  }).join('');
  return `<div class="an-outils">${rubriques}${R.location ? liste('offre', 'Vente ou location', 'Vente ou location', [['vente', 'À vendre'], ['location', 'À louer']], f.offre) : ''}${details}${liste('tri', 'Ordre', 'Les plus récentes', [['prix', 'Prix croissant']], f.tri)}<span class="an-compte" id="an-compte">${total} annonce${total > 1 ? 's' : ''}</span></div>`;
}
const uneHtml = (R: ReglagesLus, a: AnnoncePublique, titre: 'h2' | 'h3') => `<article class="an-une">${carteAnnonce.photo({ ...a, photo: a.photoGrande ?? a.photo })}<div class="an-corps"><p>À la une</p><${titre}>${esc(a.titre)}</${titre}><p class="an-carac">${caracs(R, a)}</p>${prixHtml(R, a)}<a class="btn btn--accent" href="${esc(a.lien)}" aria-label="Voir l’annonce : ${esc(a.titre)}">Voir l’annonce</a></div></article>`;

export function catalogueHtml(R: Catalogue, annonces: AnnoncePublique[], q: Filtres): string {
  if (!annonces.length) return '<p class="an-vide">Aucune annonce pour le moment. Revenez bientôt.</p>';
  const f = lireFiltres(R, q), retenues = filtrer(annonces, f), pages = Math.max(1, Math.ceil(retenues.length / PAR_PAGE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(q.page)) || 1));
  const une = !f.actifs && page === 1 ? retenues.find(a => a.aLaUne) : undefined;
  const lot = retenues.slice((page - 1) * PAR_PAGE, page * PAR_PAGE).filter(a => a !== une);
  const vers = (n: number) => esc(`?${new URLSearchParams([...Object.entries(q).filter((x): x is [string, string] => typeof x[1] === 'string' && x[0] !== 'page'), ...(n > 1 ? [['page', String(n)]] : [])] as [string, string][])}`);
  return `${outils(R, annonces, f, retenues.length)}${une ? uneHtml(R, une, 'h2') : ''}<h2 class="sr-only">Annonces</h2>${lot.length || une ? `<div class="an-grille">${lot.map(a => vignette(R, a)).join('')}</div>` : '<p class="an-vide">Aucune annonce ne correspond à ces filtres. <button type="button" class="lien" data-vider>Tout afficher</button></p>'}`
    + (pages > 1 ? `<nav class="pagination" aria-label="Pages du catalogue">${page > 1 ? `<a class="btn btn--ligne" href="${vers(page - 1)}">Page précédente</a>` : ''}<span class="pagination__page">Page ${page} sur ${pages}</span>${page < pages ? `<a class="btn btn--ligne" href="${vers(page + 1)}">Page suivante</a>` : ''}</nav>` : '');
}

// contact : bouton ou texte de la colonne, d'après les modules (routes/accueil-public.ts)
export function ficheHtml(R: Catalogue, a: AnnoncePublique & { texte: string; photos: { url: string; urlMini: string }[]; decorateur: string | null }, autres: AnnoncePublique[], contact: string): string {
  const [couverture] = a.photos, rubrique = R.rubriques.find(r => r.id === a.rubriqueId)?.nom, ligne = (nom: string, v: string) => (v ? `<div><dt>${esc(nom)}</dt><dd>${esc(v)}</dd></div>` : '');
  const details = ligne('Rubrique', rubrique ?? '') + ligne('Décorateur', a.decorateur ?? '') + R.details.filter(d => concerne(d, a)).map(d => ligne(d.nom, valeur(d, a))).join('');
  return `<a class="an-retour" href="/annonces.html" data-retour>${RETOUR}${esc(R.titre)}</a>
    <div class="an-fiche"><div class="an-galerie">
      <div class="an-photo${couverture ? '' : ' an-photo--vide'}" id="an-grande">${couverture ? `<img src="${esc(couverture.url)}" alt="${esc(a.titre)}" fetchpriority="high">` : '<img src="/assets/logo-mini.png" alt="">'}${a.reservee ? '<span class="an-etat">Réservé</span>' : ''}</div>
      ${a.photos.length > 1 ? `<div class="an-vues" role="group" aria-label="Photos">${a.photos.map((p, i) => `<button type="button" data-vue="${esc(p.url)}" aria-pressed="${!i}" aria-label="Photo ${i + 1} sur ${a.photos.length}"><img src="${esc(p.urlMini)}" alt=""></button>`).join('')}</div>` : ''}</div>
    <aside class="an-cote"><h1>${esc(a.titre)}</h1>${prixHtml(R, a)}${details ? `<dl class="an-dl">${details}</dl>` : ''}<div class="an-contact">${contact}<button type="button" class="btn btn--ligne" data-copier>Copier le lien</button></div></aside>
    ${a.texte ? `<div class="an-texte">${a.texte.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>` : ''}</div>
    ${autres.length ? `<section class="an-autres"><h2>À voir aussi</h2><div class="an-grille an-grille--trois">${autres.map(x => vignette(R, x)).join('')}</div></section>` : ''}`;
}
// trois autres annonces, celles de la même rubrique d'abord
export const aVoirAussi = (annonces: AnnoncePublique[], a: AnnoncePublique) => annonces.filter(x => x.id !== a.id).sort((x, y) => Number(y.rubriqueId === a.rubriqueId) - Number(x.rubriqueId === a.rubriqueId)).slice(0, 3);
export const annonceAbsenteHtml = (R: Catalogue) => `<div class="page-vide"><h1>Cette annonce n’est plus en ligne</h1><p>Elle a peut-être été vendue ou retirée.</p><a class="btn btn--accent" href="/annonces.html">Revenir à «\u00a0${esc(R.titre)}\u00a0»</a></div>`;

// section de l'accueil : l'annonce à la une, puis les trois plus récentes ; absente sans annonce
export function injecterAnnonces(html: string, R: Catalogue | null, annonces: AnnoncePublique[]): string {
  if (!R || !annonces.length) return html;
  const une = annonces.find(a => a.aLaUne), lot = annonces.filter(a => a !== une).slice(0, 3);
  return html.replace('<div class="wrap" id="annonces-contenu"></div>', () => `<div class="wrap" id="annonces-contenu"><div class="section__tete"><h2 class="section__titre">${esc(R.titre)}</h2><a class="btn btn--ligne" href="/annonces.html">Voir toutes les annonces</a></div>${une ? uneHtml(R, une, 'h3') : ''}${lot.length ? `<div class="an-grille an-grille--trois">${lot.map(a => vignette(R, a)).join('')}</div>` : ''}</div>`)
    .replace(/ data-si-annonces hidden/g, '');
}
