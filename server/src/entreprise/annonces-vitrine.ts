// ENTREPRISE — annonces (module « annonces ») côté public : catalogue filtré, page d'une annonce et section de l'accueil, écrits dans
// le HTML envoyé (rien ne saute à l'affichage, et une adresse filtrée se partage). Fonctions pures (testées) : la lecture en base est
// dans annonces.ts, les routes dans routes/accueil-public.ts. Filtres dans l'adresse : assets/js/annonces.js.
import { carteAnnonce, type AnnonceLue, type DetailLu, type ReglagesLus } from './annonces.js';

const { esc, prixHtml, caracs, valeur, reponses, concerne, vignette } = carteAnnonce;
const PAR_PAGE = 24;
export type AnnoncePublique = AnnonceLue & { id: number; aLaUne: boolean; aLaUneLe?: Date | null; photoGrande?: string | null };
export type Catalogue = ReglagesLus & { titre: string; phrase: string };
type Filtres = Record<string, unknown>;

const fleche = (d: string) => `<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const RETOUR = fleche('M19 12H5M11 6l-6 6 6 6'), AGRANDIR = fleche('M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7');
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
  return { rubrique, offre, details, tri: q.tri === 'prix' ? 'prix' : '', criteres: !!offre || details.some(x => x.v) || q.tri === 'prix' };
}
type FiltresLus = ReturnType<typeof lireFiltres>;
export function filtrer(liste: AnnoncePublique[], f: FiltresLus): AnnoncePublique[] {
  const convient = (d: DetailLu, v: string, a: AnnoncePublique) => !v || (concerne(d, a) && (d.type === 'choix' ? reponses(d, a).includes(v) : d.type === 'ouinon' ? a.valeurs[d.id] === true : typeof a.valeurs[d.id] === 'number' && a.valeurs[d.id] as number >= Number(v)));
  const l = liste.filter(a => (f.rubrique === null || a.rubriqueId === f.rubrique) && (!f.offre || a.offre === f.offre || a.offre === 'deux') && f.details.every(({ d, v }) => convient(d, v, a)));
  if (!f.tri) return l;
  const m = new Map(l.map(a => [a, montant(a, f.offre === 'location')]));
  return l.sort((x, y) => { const p = m.get(x)!, q = m.get(y)!; return p === q ? 0 : p - q; });   // Infinity - Infinity vaut NaN
}

function outils(R: Catalogue, annonces: AnnoncePublique[], f: FiltresLus, total: number): string {
  const details = f.details.flatMap(({ d, v }) => {
    const c = { cle: `d${d.id}`, nom: d.nom, v };
    if (d.type === 'ouinon') return [c];
    // un nombre se choisit parmi ceux des annonces en ligne ; celui de l'adresse reste proposé même si l'annonce a disparu
    const nombres = d.type === 'nombre' ? [...new Set([...annonces.filter(a => concerne(d, a)).map(a => a.valeurs[d.id]).filter((n): n is number => typeof n === 'number' && n > 0), ...(v ? [Number(v)] : [])])].sort((x, y) => x - y) : [];
    const options: [string, string][] = d.type === 'choix' ? d.choix.map(x => [x, x]) : nombres.map(n => [String(n), `${carteAnnonce.milliers(n)}${d.unite ? ` ${d.unite}` : ''} ou plus`]);
    return options.length ? [{ ...c, options }] : [];
  });
  return carteAnnonce.outils({
    rubriques: R.rubriques.length ? [{ v: '', nom: 'Tout', actif: f.rubrique === null }, ...R.rubriques.map(r => ({ v: String(r.id), nom: r.nom, actif: f.rubrique === r.id }))] : [],
    criteres: [...(R.location ? [{ cle: 'offre', nom: 'Vente ou location', v: f.offre, options: [['vente', 'À vendre'], ['location', 'À louer']] as [string, string][] }] : []), ...details],
    total, tri: f.tri,
  });
}
// h2 : la une du catalogue, en haut de page, chargée tout de suite ; h3 : celle de l'accueil, plus bas, en différé
const uneHtml = (R: ReglagesLus, a: AnnoncePublique, titre: 'h2' | 'h3') => `<article class="an-une">${carteAnnonce.photo({ ...a, aLaUne: false, photo: a.photoGrande ?? a.photo }).replace('loading="lazy"', titre === 'h2' ? 'fetchpriority="high"' : 'loading="lazy"')}<div class="an-corps"><p>À la une</p><${titre}>${esc(a.titre)}</${titre}><p class="an-carac">${caracs(R, a)}</p>${prixHtml(R, a)}<a class="btn btn--accent" href="${esc(a.lien)}" aria-label="Voir l’annonce : ${esc(a.titre)}">Voir l’annonce</a></div></article>`;

// une annonce à la une par rubrique, mais un seul grand bloc : la dernière choisie ; les autres gardent leur étiquette dans la grille
const enGrand = (liste: AnnoncePublique[]) => liste.filter(a => a.aLaUne).sort((x, y) => Number(y.aLaUneLe ?? 0) - Number(x.aLaUneLe ?? 0))[0];
export function catalogueHtml(R: Catalogue, annonces: AnnoncePublique[], q: Filtres): string {
  if (!annonces.length) return '<p class="an-vide">Aucune annonce pour le moment. Revenez bientôt.</p>';
  const f = lireFiltres(R, q), retenues = filtrer(annonces, f), pages = Math.max(1, Math.ceil(retenues.length / PAR_PAGE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(q.page)) || 1));
  // la une reste en tête dans sa rubrique ; un critère ou un tri remet toutes les annonces à égalité
  const une = !f.criteres && page === 1 ? enGrand(retenues) : undefined;
  const lot = retenues.slice((page - 1) * PAR_PAGE, page * PAR_PAGE).filter(a => a !== une);
  const vers = (n: number) => esc(`?${new URLSearchParams([...Object.entries(q).filter((x): x is [string, string] => typeof x[1] === 'string' && x[0] !== 'page'), ...(n > 1 ? [['page', String(n)]] : [])] as [string, string][])}`);
  return `${outils(R, annonces, f, retenues.length)}${une ? uneHtml(R, une, 'h2') : ''}<h2 class="sr-only">Annonces</h2>${lot.length || une ? `<div class="an-grille">${lot.map(a => vignette(R, a)).join('')}</div>` : '<p class="an-vide">Aucune annonce ne correspond à ces filtres. <button type="button" class="lien" data-vider>Tout afficher</button></p>'}`
    + (pages > 1 ? `<nav class="pagination" aria-label="Pages du catalogue">${page > 1 ? `<a class="btn btn--ligne" href="${vers(page - 1)}">Page précédente</a>` : ''}<span class="pagination__page">Page ${page} sur ${pages}</span>${page < pages ? `<a class="btn btn--ligne" href="${vers(page + 1)}">Page suivante</a>` : ''}</nav>` : '');
}

// contact : bouton ou texte de la colonne, d'après les modules (routes/accueil-public.ts) ; rien si l'annonce est réservée
export function ficheHtml(R: Catalogue, a: AnnoncePublique & { texte: string; photos: { url: string; urlMini: string }[]; decorateur: string | null }, autres: AnnoncePublique[], contact: string): string {
  const [couverture] = a.photos, rubrique = R.rubriques.find(r => r.id === a.rubriqueId)?.nom, ligne = (nom: string, v: string) => (v ? `<div><dt>${esc(nom)}</dt><dd>${esc(v)}</dd></div>` : '');
  const details = ligne('Rubrique', rubrique ?? '') + ligne('Décorateur', a.decorateur ?? '') + R.details.filter(d => concerne(d, a)).map(d => ligne(d.nom, valeur(d, a))).join('');
  return `<a class="an-retour" href="/annonces.html" data-retour>${RETOUR}${esc(R.titre)}</a>
    <div class="an-fiche"><div class="an-galerie">
      <div class="an-photo${couverture ? '' : ' an-photo--vide'}" id="an-grande">${couverture ? `<button type="button" class="an-agrandir" data-agrandir aria-label="Voir la photo en grand"><img src="${esc(couverture.url)}" alt="${esc(a.titre)}" fetchpriority="high">${AGRANDIR}</button>` : '<img src="/assets/logo-mini.png" alt="">'}${a.reservee ? '<span class="an-etat">Réservé</span>' : ''}</div>
      ${a.photos.length > 1 ? `<div class="an-vues" role="group" aria-label="Photos">${a.photos.map((p, i) => `<button type="button" data-vue="${esc(p.url)}" aria-pressed="${!i}" aria-label="Photo ${i + 1} sur ${a.photos.length}"><img src="${esc(p.urlMini)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}</div>
    <aside class="an-cote"><h1>${esc(a.titre)}</h1>${prixHtml(R, a)}${details ? `<dl class="an-dl">${details}</dl>` : ''}<div class="an-contact">${a.reservee ? '' : contact}<button type="button" class="btn btn--ligne" data-copier>Copier le lien</button><p class="an-copie" role="status"></p></div></aside>
    ${a.texte ? `<div class="an-texte">${a.texte.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>` : ''}</div>
    ${autres.length ? `<section class="an-autres"><h2>À voir aussi</h2><div class="an-grille an-grille--trois">${autres.map(x => vignette(R, x)).join('')}</div></section>` : ''}`;
}
// trois autres annonces, celles de la même rubrique d'abord
export const aVoirAussi = (annonces: AnnoncePublique[], a: AnnoncePublique) => annonces.filter(x => x.id !== a.id).sort((x, y) => Number(y.rubriqueId === a.rubriqueId) - Number(x.rubriqueId === a.rubriqueId)).slice(0, 3);
export const annonceAbsenteHtml = (R: Catalogue) => `<div class="page-vide"><h1>Cette annonce n’est plus en ligne</h1><p>Elle a peut-être été vendue ou retirée.</p><a class="btn btn--accent" href="/annonces.html">Revenir à «\u00a0${esc(R.titre)}\u00a0»</a></div>`;

// section de l'accueil : l'annonce à la une, puis les trois plus récentes ; absente sans annonce
export function injecterAnnonces(html: string, R: Catalogue | null, annonces: AnnoncePublique[]): string {
  if (!R || !annonces.length) return html;
  const une = enGrand(annonces), lot = annonces.filter(a => a !== une).slice(0, 3);
  return html.replace('<div class="wrap" id="annonces-contenu"></div>', () => `<div class="wrap" id="annonces-contenu"><div class="section__tete"><h2 class="section__titre">${esc(R.titre)}</h2><a class="btn btn--ligne" href="/annonces.html">Voir toutes les annonces</a></div>${une ? uneHtml(R, une, 'h3') : ''}${lot.length ? `<div class="an-grille an-grille--trois">${lot.map(a => vignette(R, a)).join('')}</div>` : ''}</div>`)
    .replace(/ data-si-annonces hidden/g, '');
}
