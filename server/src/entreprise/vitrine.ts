// ENTREPRISE — contenu de la vitrine publique (module « vitrine », table services_vitrine…) : services de la page d'accueil,
// leurs étiquettes et les postes ouverts. Autant de services qu'on veut, ordre réglable, masqués ou supprimés
// définitivement (aucune table ne référence un service par id). Photo : routes/vitrine.ts (clé d'apparence service-<id>).
import { prisma } from '../socle/db.js';
import { couleur as validerCouleur } from '../socle/http.js';
import { definirReglage, reglage } from '../socle/reglages.js';
import { Refus } from './refus.js';

const texte = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const codeErreur = (e: unknown) => (e as { code?: string }).code;

export const RESUME_MAX = 120, DESCRIPTION_MAX = 400, INCLUS_MAX = 6, POINT_MAX = 60;
const ETIQUETTES_MAX = 30, POSTES_MAX = 30;

export type ServiceVitrine = {
  id: number; nom: string; resume: string; description: string; inclus: string[]; etiquetteIds: number[]; position: number; masque: boolean;
};
export type EtiquetteService = { id: number; nom: string; couleur: string };

export async function listerServices(): Promise<ServiceVitrine[]> {
  return (await prisma.serviceVitrine.findMany({ orderBy: { position: 'asc' } })).map(s => ({ ...s, inclus: Array.isArray(s.inclus) ? s.inclus.map(String) : [] }));
}
export const listerEtiquettes = (): Promise<EtiquetteService[]> => prisma.etiquetteService.findMany({ orderBy: [{ position: 'asc' }, { nom: 'asc' }] });
export async function serviceDe(id: number): Promise<ServiceVitrine | undefined> { return (await listerServices()).find(s => s.id === id); }

// ---- saisie d'un service (fonction pure, testée) : seules les étiquettes qui existent encore, sans doublon ----
export function lireService(b: Record<string, unknown>, etiquettes: readonly EtiquetteService[]) {
  const nom = texte(b.nom, 60);
  if (!nom) throw new Refus('Donnez un nom au service.');
  const resume = String(b.resume ?? '').trim();
  if (resume.length > RESUME_MAX) throw new Refus(`Le résumé tient en ${RESUME_MAX} caractères au plus.`);
  const description = String(b.description ?? '').trim();
  if (description.length > DESCRIPTION_MAX) throw new Refus(`Décrivez ce service en ${DESCRIPTION_MAX} caractères au plus.`);
  const inclus = (Array.isArray(b.inclus) ? b.inclus : []).map(p => String(p ?? '').trim()).filter(Boolean);
  if (inclus.length > INCLUS_MAX) throw new Refus(`${INCLUS_MAX} points inclus au plus.`);
  const tropLong = inclus.find(p => p.length > POINT_MAX);
  if (tropLong) throw new Refus(`« ${tropLong.slice(0, 30)}… » dépasse ${POINT_MAX} caractères.`);
  const saisies = Array.isArray(b.etiquetteIds) ? b.etiquetteIds.map(Number) : [];
  const etiquetteIds = [...new Set(saisies)].filter(id => etiquettes.some(e => e.id === id));
  return { nom, resume, description, inclus, etiquetteIds, masque: !!b.masque };
}

export async function creerService(b: Record<string, unknown>): Promise<number> {
  const s = lireService(b, await listerEtiquettes());
  const dernier = await prisma.serviceVitrine.aggregate({ _max: { position: true } });
  return (await prisma.serviceVitrine.create({ data: { ...s, position: (dernier._max.position ?? 0) + 1 } })).id;
}
export async function modifierService(id: number, b: Record<string, unknown>): Promise<void> {
  const s = lireService(b, await listerEtiquettes());
  try { await prisma.serviceVitrine.update({ where: { id }, data: s }); }
  catch (e) { if (codeErreur(e) === 'P2025') throw new Refus('Service introuvable.', 404); throw e; }
}
// nouvel ordre complet (liste des id)
export async function ordonnerServices(ids: unknown): Promise<void> {
  const liste = Array.isArray(ids) ? ids.map(Number) : [];
  const actuels = await prisma.serviceVitrine.findMany({ select: { id: true } });
  if (liste.length !== actuels.length || !actuels.every(s => liste.includes(s.id))) throw new Refus('Ordre incomplet : actualisez la page puis réessayez.');
  await prisma.$transaction(liste.map((id, i) => prisma.serviceVitrine.update({ where: { id }, data: { position: i + 1 } })));
}
// sa photo (apparence_images) part au nettoyage du stockage comme un remplacement normal
export async function supprimerService(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM services_vitrine WHERE id = ${id} FOR UPDATE`;   // même verrou que changerImage : pas de photo orpheline
    const photo = await tx.apparenceImage.findUnique({ where: { cle: `service-${id}` } });
    if (photo) {
      await tx.apparenceImage.delete({ where: { cle: `service-${id}` } });
      await tx.imageRetiree.create({ data: { cle: photo.cleImage, url: photo.url, cleMini: photo.cleMini, urlMini: photo.urlMini } });
    }
    await tx.serviceVitrine.delete({ where: { id } });
  });
}

// ---- étiquettes ----
const nomPris = (e: unknown) => codeErreur(e) === 'P2002';
function lireEtiquette(b: Record<string, unknown>) {
  const nom = texte(b.nom, 40);
  if (!nom) throw new Refus('Donnez un nom à l’étiquette.');
  const c = validerCouleur(b.couleur);
  if (!c) throw new Refus('Couleur invalide.');
  return { nom, couleur: c };
}
export async function creerEtiquette(b: Record<string, unknown>): Promise<void> {
  const e = lireEtiquette(b);
  if (await prisma.etiquetteService.count() >= ETIQUETTES_MAX) throw new Refus(`${ETIQUETTES_MAX} étiquettes au plus : regroupez-en avant d’en créer une autre.`);
  const dernier = await prisma.etiquetteService.aggregate({ _max: { position: true } });
  try { await prisma.etiquetteService.create({ data: { ...e, position: (dernier._max.position ?? -1) + 1 } }); }
  catch (err) { if (nomPris(err)) throw new Refus(`L’étiquette « ${e.nom} » existe déjà.`, 409); throw err; }
}
export async function modifierEtiquette(id: number, b: Record<string, unknown>): Promise<void> {
  const e = lireEtiquette(b);
  try { await prisma.etiquetteService.update({ where: { id }, data: e }); }
  catch (err) {
    if (nomPris(err)) throw new Refus(`L’étiquette « ${e.nom} » existe déjà.`, 409);
    if (codeErreur(err) === 'P2025') throw new Refus('Étiquette introuvable.', 404);
    throw err;
  }
}
// retirée de tous les services qui la portaient : un service ne garde jamais un id d'étiquette disparu
export async function supprimerEtiquette(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.etiquetteService.deleteMany({ where: { id } });
    const porteurs = await tx.serviceVitrine.findMany({ where: { etiquetteIds: { has: id } }, select: { id: true, etiquetteIds: true } });
    for (const s of porteurs) await tx.serviceVitrine.update({ where: { id: s.id }, data: { etiquetteIds: s.etiquetteIds.filter(x => x !== id) } });
  });
}

// ---- postes ouverts : réglés à la main (jamais calculés depuis l'effectif réel) ----
export const listerPostes = () => prisma.posteOuvert.findMany({ orderBy: [{ position: 'asc' }, { nom: 'asc' }] });
function lirePoste(b: Record<string, unknown>) {
  const nom = texte(b.nom, 80);
  if (!nom) throw new Refus('Donnez un nom au poste.');
  const nombre = Number(b.nombre);
  if (!Number.isInteger(nombre) || nombre < 0 || nombre > 999) throw new Refus('Le nombre de places doit être un entier entre 0 et 999.');
  return { nom, nombre };
}
export async function creerPoste(b: Record<string, unknown>): Promise<void> {
  const p = lirePoste(b);
  if (await prisma.posteOuvert.count() >= POSTES_MAX) throw new Refus(`${POSTES_MAX} postes au plus : regroupez-en avant d’en créer un autre.`);
  const dernier = await prisma.posteOuvert.aggregate({ _max: { position: true } });
  await prisma.posteOuvert.create({ data: { ...p, position: (dernier._max.position ?? -1) + 1 } });
}
export async function modifierPoste(id: number, b: Record<string, unknown>): Promise<void> {
  const p = lirePoste(b);
  try { await prisma.posteOuvert.update({ where: { id }, data: p }); }
  catch (err) { if (codeErreur(err) === 'P2025') throw new Refus('Poste introuvable.', 404); throw err; }
}
export const supprimerPoste = (id: number) => prisma.posteOuvert.deleteMany({ where: { id } });

// ---- lecture publique de la page d'accueil : services non masqués avec leurs étiquettes résolues, postes à pourvoir ----
export async function servicesPublics(urlPhoto: (s: ServiceVitrine, mini: boolean) => string | null) {
  const [services, etiquettes] = await Promise.all([listerServices(), listerEtiquettes()]);
  return services.filter(s => !s.masque).map(s => ({
    id: s.id, nom: s.nom, resume: s.resume, description: s.description, inclus: s.inclus, urlPhoto: urlPhoto(s, false), urlPhotoMini: urlPhoto(s, true),
    etiquettes: s.etiquetteIds.map(id => etiquettes.find(e => e.id === id)).filter((e): e is EtiquetteService => !!e).map(e => ({ nom: e.nom, couleur: e.couleur })),
  }));
}
export const postesPublics = async () => (await listerPostes()).filter(p => p.nombre > 0);

// ---- page d'accueil : sections rendues par le serveur, dans le HTML envoyé (rien ne se redessine après l'arrivée de la page) ----
// index.html garde ses sections cachées (`data-si-services`, `data-si-postes` + `hidden`) et deux conteneurs vides ; on remplit
// les conteneurs et on retire `hidden` seulement s'il y a quelque chose à montrer. Fonction pure (testée).
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// flèche dessinée, jamais un caractère (docs/design.md)
export const FLECHE = '<svg class="fleche" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
export type ServicePublic = Awaited<ReturnType<typeof servicesPublics>>[number];
type PostePublic = { nom: string; nombre: number };

const etiquettesHtml = (liste: ServicePublic['etiquettes']) => liste.length
  ? `<p class="etiquettes">${liste.map(t => `<span class="etiquette"${/^#[0-9a-f]{6}$/i.test(t.couleur) ? ` data-couleur="${t.couleur}"` : ''}>${esc(t.nom)}</span>`).join('')}</p>` : '';

export type PrimesPubliques = { paliers: { seuil: number; prime: number }[]; quotaArrivee: number; prixMoyen: number | null };
const nombre = (n: number) => n.toLocaleString('fr-FR');
const dollars = (n: number) => `${nombre(Math.round(n))} $`;
// Primes de la semaine sous les postes ouverts (paliers communs de run ; jamais de salaire) : seuil, prime et, si le site
// a des ventes récentes, une estimation du chiffre d'affaires du palier. Pure (testée).
export function primesHtml(p: PrimesPubliques): string {
  // --r : part du chemin parcouru (la hauteur d'une marche, le remplissage d'une jauge), du premier palier au dernier
  const n = p.paliers.length, haut = p.paliers[n - 1], dansLaListe = p.paliers.some(l => l.seuil === p.quotaArrivee);
  const cartes = p.paliers.map((l, i) => `<li class="primes__palier" style="--r:${((i + 1) / n).toFixed(3)}"><b>+\u00a0${dollars(l.prime)}</b><span>dès ${nombre(l.seuil)}\u00a0unités vendues</span>${p.prixMoyen ? `<small>≈\u00a0${dollars(l.seuil * p.prixMoyen)} de ventes</small>` : ''}${l.seuil === p.quotaArrivee ? '<em>Votre quota à l’arrivée</em>' : ''}</li>`).join('');
  const arrivee = p.quotaArrivee && !dansLaListe ? ` À l’arrivée, le quota est de ${nombre(p.quotaArrivee)}\u00a0unités par semaine, sans prime.` : '';
  const seul = haut && n > 1 ? `Seul le palier le plus haut atteint compte\u00a0: à ${nombre(haut.seuil)}\u00a0unités, la prime est de ${dollars(haut.prime)}.` : '';
  // « plus la prime monte » n'est vrai qu'avec au moins deux paliers, aux primes toutes croissantes
  const monte = n > 1 && p.paliers.every((l, i) => !i || l.prime > p.paliers[i - 1]!.prime);
  const regle = monte ? 'Plus vous vendez dans la semaine, plus la prime monte.' : 'La prime dépend du palier atteint dans la semaine.';
  const moyenne = p.prixMoyen ? `Une unité se vend ${dollars(p.prixMoyen)} en moyenne.` : '';
  return `<div class="primes" id="primes-vitrine"><div class="primes__tete"><h3>Primes de la semaine</h3><p class="primes__intro">${regle} Elle s’ajoute à ce que rapportent les ventes.${arrivee}</p></div><ul class="primes__paliers${n > 8 ? ' primes__paliers--nombreux' : ''}">${cartes}</ul>${seul || moyenne ? `<p class="primes__note">${[seul, moyenne].filter(Boolean).join(' ')}</p>` : ''}</div>`;
}

// Fonds alternés de l'accueil, posés sur les sections réellement affichées (`<section class="section"` sans `hidden`) :
// une section masquée (module éteint, rien à montrer) ne laisse pas deux fonds identiques se suivre. Appelée en dernier,
// une fois chaque section montrée ou laissée cachée. Une section écrite avec d'autres classes n'est ni touchée ni comptée.
// Lue par le style Nuit (et les vitrines d'avant les trois styles). `premiere` : section que la feuille remonte en tête.
export function alternerFonds(html: string, premiere = ''): string {
  let rang = premiere ? 1 : 0;
  return html.replace(/<section class="section"([^>]*)>/g, (balise, attributs: string) =>
    /\shidden(?=[\s>=]|$)/.test(attributs) || (premiere && attributs.includes(`id="${premiere}"`)) ? balise : `<section class="section${rang++ % 2 ? ' section--alt' : ''}"${attributs}>`);
}

export function injecterVitrine(html: string, services: ServicePublic[], postes: PostePublic[], primes?: PrimesPubliques | null): string {
  if (services.length) {
    // fiche d'une page d'avant (sans le cadre des photos, assets/js/vitrine.js d'origine) : elle ne montre pas le résumé, donc pas de bouton sur une fiche vide
    const ancienne = !html.includes('id="services-cadre"');
    const cartes = services.map((s, i) => `<article class="carte carte--service${s.urlPhotoMini ? '' : ' carte--sans-photo'}${i ? '' : ' actif'}">${s.urlPhotoMini ? `<img class="carte__photo" src="${esc(s.urlPhotoMini)}" alt="" loading="lazy" width="340" height="191">` : ''}<h3>${esc(s.nom)}</h3>${s.resume ? `<p>${esc(s.resume)}</p>` : ''}${etiquettesHtml(s.etiquettes)}${ancienne && !s.description && !s.inclus.length ? '' : `<button type="button" class="btn btn--ligne" data-service="${i}" aria-label="Découvrir : ${esc(s.nom)}">Découvrir${FLECHE}</button>`}</article>`).join('');
    // données de la fiche (fenêtre « Découvrir ») : « < » échappé, le bloc ne peut pas se refermer sur une saisie
    const donnees = JSON.stringify(services.map(({ nom, resume, description, inclus, urlPhoto, etiquettes }) => ({ nom, resume, description, inclus, urlPhoto, etiquettes }))).replace(/</g, '\\u003c');
    html = html.replace('<div class="cartes cartes--services" id="services-liste"></div>', () => `<div class="cartes cartes--services" id="services-liste">${cartes}</div><script type="application/json" id="vitrine-services">${donnees}</script>`)
      .replace(/ data-si-services hidden/g, '');
  }
  if (postes.length) {
    const lignes = postes.map(p => `<li class="poste"><strong>${esc(p.nom)}</strong><span class="poste__places">${p.nombre} place${p.nombre > 1 ? 's' : ''}</span><button type="button" class="btn btn--ligne" data-ouvrir-candidature="${esc(p.nom)}" aria-label="Postuler : ${esc(p.nom)}" data-si-recrutement hidden>Postuler${FLECHE}</button></li>`).join('');
    html = html.replace('<ul class="postes" id="postes-liste"></ul>', () => `<ul class="postes" id="postes-liste">${lignes}</ul>${primes?.paliers.length ? primesHtml(primes) : ''}`).replace(/ data-si-postes hidden/g, '');
  }
  return html;
}

// adresse de la photo d'un service (la version change avec la photo : jamais l'ancienne en cache) ; masqué : par la gestion seulement
// version dans l'adresse : une photo remplacée change d'adresse, le navigateur ne garde jamais l'ancienne
export function urlPhoto(s: { id: number; masque?: boolean }, photo: { majLe: Date } | undefined, mini = false): string | null {
  if (!photo) return null;
  const base = s.masque ? `/api/vitrine/services/${s.id}/apercu${mini ? '-mini' : ''}` : `/assets/img/service-${s.id}${mini ? '-mini' : ''}.webp`;
  return `${base}?v=${photo.majLe.getTime()}`;
}

// ---- section « Qui sommes-nous » : titre, texte et informations réglés depuis Vitrine → Présentation ----
// Un seul réglage JSON (`vitrine.presentation`), sans table. Tant qu'il est vide, index.html garde son texte d'origine ; la gestion
// le lit alors dans la page servie (extrairePresentation) pour pré-remplir le formulaire. Fonctions pures testées.
export const CLE_PRESENTATION = 'vitrine.presentation';
export const TITRE_MAX = 80, TEXTE_MAX = 1500, INFOS_MAX = 8, LIBELLE_MAX = 40, VALEUR_MAX = 120;
export type Presentation = { titre: string; texte: string; infos: { libelle: string; valeur: string }[] };

export function lirePresentation(b: Record<string, unknown>): Presentation {
  const titre = texte(b.titre, TITRE_MAX + 1);
  if (!titre) throw new Refus('Donnez un titre à la section.');
  if (titre.length > TITRE_MAX) throw new Refus(`Le titre tient en ${TITRE_MAX} caractères au plus.`);
  const corps = String(b.texte ?? '').trim();
  if (corps.length > TEXTE_MAX) throw new Refus(`Le texte tient en ${TEXTE_MAX} caractères au plus.`);
  const lignes = (Array.isArray(b.infos) ? b.infos : []).map(i => ({ libelle: String((i as Record<string, unknown>)?.libelle ?? '').trim(), valeur: String((i as Record<string, unknown>)?.valeur ?? '').trim() }))
    .filter(i => i.libelle || i.valeur);   // une ligne laissée vide est simplement ignorée
  if (lignes.length > INFOS_MAX) throw new Refus(`${INFOS_MAX} informations au plus.`);
  if (lignes.some(i => !i.libelle || !i.valeur)) throw new Refus('Chaque information a un libellé et une valeur.');
  if (lignes.some(i => i.libelle.length > LIBELLE_MAX)) throw new Refus(`Un libellé tient en ${LIBELLE_MAX} caractères au plus.`);
  if (lignes.some(i => i.valeur.length > VALEUR_MAX)) throw new Refus(`Une valeur tient en ${VALEUR_MAX} caractères au plus.`);
  return { titre, texte: corps, infos: lignes };
}
export function presentationEnregistree(): Presentation | null {
  const brut = reglage(CLE_PRESENTATION);
  if (!brut) return null;
  try { return lirePresentation(JSON.parse(brut)); } catch { return null; }   // réglage abîmé : on retombe sur la page d'origine
}
export async function enregistrerPresentation(b: Record<string, unknown>): Promise<void> {
  await definirReglage(CLE_PRESENTATION, JSON.stringify(lirePresentation(b)));
}

const SECTION = /(<section class="section"[^>]* id="entreprise"[^>]*>)([\s\S]*?)(<\/section>)/;
const TITRE = /(<h2 class="section__titre">)([\s\S]*?)(<\/h2>)/;
// de la fin du titre à la fin de la colonne de texte (juste avant la liste des informations) : <p> nus ou <div class="texte">
const CORPS = /(<\/h2>)([\s\S]*?)(<\/div>\s*(?:<!--[\s\S]*?-->\s*)?<dl class="faits">)/;
const INFOS = /<dl class="faits">[\s\S]*?<\/dl>/;
const defaire = (v: string) => v.replace(/&#(x?)([0-9a-f]+);/gi, (_m, h: string, n: string) => String.fromCodePoint(parseInt(n, h ? 16 : 10)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// remplace titre, texte et informations en gardant la structure de la page (surtitre, enveloppe « texte » éventuelle) ; sans la
// section attendue, la page est renvoyée telle quelle
export function injecterPresentation(html: string, p: Presentation): string {
  const m = SECTION.exec(html);
  if (!m || !TITRE.test(m[2]) || !CORPS.test(m[2]) || !INFOS.test(m[2])) return html;
  const paragraphes = p.texte.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => `<p>${esc(l)}</p>`).join('\n          ');
  const dl = `<dl class="faits">\n${p.infos.map(i => `          <div><dt>${esc(i.libelle)}</dt><dd>${esc(i.valeur)}</dd></div>`).join('\n')}\n        </dl>`;
  const interieur = m[2]
    .replace(TITRE, (_t, a: string, _x, c: string) => `${a}${esc(p.titre)}${c}`)
    .replace(CORPS, (_t, a: string, milieu: string, fin: string) => `${a}\n          ${/class="texte"/.test(milieu) ? `<div class="texte">\n          ${paragraphes}\n          </div>` : paragraphes}\n        ${fin}`)
    .replace(INFOS, () => dl);
  return html.replace(SECTION, () => `${m[1]}${interieur}${m[3]}`);
}

// l'inverse, sur la page déjà rendue : ce que la section affiche aujourd'hui, pour pré-remplir la gestion tant que rien n'est réglé
export function extrairePresentation(html: string): Presentation {
  const m = SECTION.exec(html), interieur = m?.[2] ?? '';
  const titre = TITRE.exec(interieur)?.[2] ?? '';
  const corps = CORPS.exec(interieur)?.[2] ?? '';
  const texteBrut = [...corps.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(x => defaire(x[1]!.trim())).join('\n');
  const infos = [...(INFOS.exec(interieur)?.[0] ?? '').matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map(x => ({ libelle: defaire(x[1]!.trim()), valeur: defaire(x[2]!.trim()) }));
  return { titre: defaire(titre.trim()), texte: texteBrut, infos };
}
