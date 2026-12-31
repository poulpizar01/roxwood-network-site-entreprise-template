// ENTREPRISE — annonces (module « annonces ») : catalogue de biens (agence immobilière) ou d'intérieurs (décorateur). Le même
// code pour les deux : le type vient de site.json (« catalogue », écran
// de paramétrage), ce que montre le catalogue (titre, rubriques, détails d'une annonce) se règle dans Annonces → Réglages.
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Prisma } from '../generated/prisma/client.js';
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { confirmerEnvoi, enregistrerImage, type ImageEnregistree } from '../socle/images.js';
import { chargerReglages, reglage } from '../socle/reglages.js';
import { moduleActif } from '../socle/site.js';
import { estCatalogue, typeCatalogue, type TypeCatalogue } from './modules.js';
import { Refus } from './refus.js';

export const TYPES_DETAIL = ['nombre', 'choix', 'ouinon', 'texte'] as const;
type TypeDetail = typeof TYPES_DETAIL[number];
export const LISTE_MAX = 20, CHOIX_MAX = 30, NOM_MAX = 40, UNITE_MAX = 20, TITRE_MAX = 40, PHRASE_MAX = 160;
const PAS_PRET = 'Le catalogue n’a pas pu être préparé au démarrage du site. Relancez le site, puis réessayez.';
const CLE = 'annonces.page';   // un seul réglage JSON : { depart, titre, phrase }

type Page = { depart: TypeCatalogue; titre: string; phrase: string };
type DetailSaisi = { cle: string; nom: string; type: TypeDetail; unite: string; choix: string[]; rubriques: string[]; surVignette: boolean; dansFiltres: boolean };
export type ReglagesSaisis = { titre: string; phrase: string; rubriques: { cle: string; nom: string }[]; details: DetailSaisi[]; supprimes: { rubriques: number[]; details: number[] } };

// ---- points de départ de chaque type : posés au démarrage du site, entièrement modifiables ensuite. location : une décoration se vend, elle ne se loue pas ----
const detail = (nom: string, type: TypeDetail, plus: Partial<DetailSaisi>) => ({ nom, type, unite: '', choix: [] as string[], rubriques: [] as string[], surVignette: true, dansFiltres: false, ...plus });
export const DEPARTS = {
  immobilier: {
    location: true, titre: 'Nos biens', phrase: 'Maisons, appartements et locaux à vendre ou à louer.',
    rubriques: ['Maisons', 'Appartements', 'Bureaux et locaux', 'Garages'],
    details: [
      detail('Secteur', 'choix', { choix: ['Los Santos', 'Blaine County', 'Paleto Bay', 'Roxwood'], dansFiltres: true }),
      detail('Places de garage', 'nombre', { unite: 'places', rubriques: ['Maisons', 'Appartements', 'Garages'], dansFiltres: true }),
      detail('Coffre', 'nombre', { unite: 'kg' }),
      detail('Meublé', 'ouinon', { rubriques: ['Maisons', 'Appartements', 'Bureaux et locaux'], dansFiltres: true }),
      detail('Équipements', 'choix', { choix: ['Piscine', 'Terrasse', 'Ascenseur', 'Cheminée', 'Jardin'], rubriques: ['Maisons', 'Appartements'], surVignette: false, dansFiltres: true }),
    ],
  },
  decoration: {
    location: false, titre: 'Nos intérieurs', phrase: 'Des ambiances déjà posées, à acheter pour votre logement ou votre commerce.',
    rubriques: ['Salons', 'Bureaux', 'Logements complets', 'Commerces'],
    details: [
      detail('Ambiance', 'choix', { choix: ['Contemporaine', 'Chaleureuse', 'Industrielle', 'Rustique'], dansFiltres: true }),
      detail('Mobilier', 'nombre', { unite: 'objets' }),
      detail('Pièces', 'nombre', { unite: 'pièces', rubriques: ['Logements complets', 'Commerces'], dansFiltres: true }),
    ],
  },
};

// ---- saisie des réglages (fonction pure, testée) ----
const court = (v: unknown) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim();
const memeNom = (a: string, b: string) => a.localeCompare(b, 'fr', { sensitivity: 'accent' }) === 0;
const objets = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number).filter(n => Number.isInteger(n) && n > 0) : []);
function verifierNoms(liste: { cle: string; nom: string }[], quoi: string, vide: string): void {
  if (liste.length > LISTE_MAX) throw new Refus(`${LISTE_MAX} ${quoi}s au plus.`);
  liste.forEach((x, i) => {
    if (!x.nom) throw new Refus(vide);
    if (x.nom.length > NOM_MAX) throw new Refus(`« ${x.nom.slice(0, 30)}… » dépasse ${NOM_MAX} caractères.`);
    if (liste.findIndex(y => memeNom(y.nom, x.nom)) !== i) throw new Refus(`Deux ${quoi}s s’appellent « ${x.nom} » : changez l’un des noms.`);
    if (!x.cle || liste.findIndex(y => y.cle === x.cle) !== i) throw new Refus('Réglages incomplets : rechargez la page puis réessayez.');
  });
}
export function lireReglages(b: Record<string, unknown>): ReglagesSaisis {
  const titre = court(b.titre), phrase = court(b.phrase);
  if (!titre) throw new Refus('Donnez un titre à la page.');
  if (titre.length > TITRE_MAX) throw new Refus(`Le titre tient en ${TITRE_MAX} caractères au plus : il s’affiche aussi dans le menu du site.`);
  if (phrase.length > PHRASE_MAX) throw new Refus(`La phrase sous le titre tient en ${PHRASE_MAX} caractères au plus.`);
  const rubriques = objets(b.rubriques).map(r => ({ cle: court(r.cle), nom: court(r.nom) }));
  verifierNoms(rubriques, 'rubrique', 'Donnez un nom à chaque rubrique.');
  const details = objets(b.details).map((d): DetailSaisi => {
    const nom = court(d.nom), type = TYPES_DETAIL.find(t => t === d.type);
    if (!type) throw new Refus(`Choisissez ce que l’équipe remplit pour « ${nom.slice(0, NOM_MAX)} ».`);
    const unite = type === 'nombre' ? court(d.unite) : '';
    if (unite.length > UNITE_MAX) throw new Refus(`L’unité de « ${nom.slice(0, NOM_MAX)} » tient en ${UNITE_MAX} caractères au plus.`);
    const choix = type !== 'choix' ? [] : (Array.isArray(d.choix) ? d.choix : []).map(court).filter((c, i, l) => c && l.findIndex(x => memeNom(x, c)) === i);
    if (type === 'choix' && !choix.length) throw new Refus(`Écrivez au moins une réponse possible pour « ${nom.slice(0, NOM_MAX)} ».`);
    if (choix.length > CHOIX_MAX) throw new Refus(`${CHOIX_MAX} réponses au plus pour « ${nom.slice(0, NOM_MAX)} ».`);
    const long = choix.find(c => c.length > NOM_MAX);
    if (long) throw new Refus(`La réponse « ${long.slice(0, 30)}… » dépasse ${NOM_MAX} caractères.`);
    const pour = [...new Set((Array.isArray(d.rubriques) ? d.rubriques : []).map(String))];
    if (!pour.every(cle => rubriques.some(r => r.cle === cle))) throw new Refus('Réglages incomplets : rechargez la page puis réessayez.');
    // un texte libre ne se filtre pas : chaque annonce aurait sa propre réponse
    return { cle: court(d.cle), nom, type, unite, choix, rubriques: pour, surVignette: d.surVignette === true, dansFiltres: d.dansFiltres === true && type !== 'texte' };
  });
  verifierNoms(details, 'détail', 'Donnez un nom à chaque détail.');
  const s = (b.supprimes ?? {}) as Record<string, unknown>;
  return { titre, phrase, rubriques, details, supprimes: { rubriques: ids(s.rubriques), details: ids(s.details) } };
}

// ---- lecture ----
export function pageAnnonces(): Page | null {
  try { const p = JSON.parse(reglage(CLE) ?? 'null'); return estCatalogue(p?.depart) ? p : null; } catch { return null; }
}
export async function reglagesAnnonces() {
  const page = pageAnnonces();
  if (!page) return { depart: null };
  const [rubriques, details, annonces] = await Promise.all([
    prisma.rubriqueAnnonce.findMany({ orderBy: { position: 'asc' }, include: { _count: { select: { annonces: true } } } }),
    prisma.detailAnnonce.findMany({ orderBy: { position: 'asc' } }),
    prisma.annonce.count(),
  ]);
  return {
    ...page, location: DEPARTS[page.depart].location, annonces,
    rubriques: rubriques.map(r => ({ id: r.id, nom: r.nom, annonces: r._count.annonces })),
    details: details.map(({ position: _, ...d }) => d),
  };
}

// ---- écriture : un seul enregistrement à la fois, réglage et tables dans la même transaction ----
type Tx = Prisma.TransactionClient;
async function ecrire(f: (tx: Tx) => Promise<Page>): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('annonces'))`;
    const valeur = JSON.stringify(await f(tx));
    await tx.reglage.upsert({ where: { cle: CLE }, update: { valeur }, create: { cle: CLE, valeur } });
  });
  await chargerReglages();
}
async function creerDetails(tx: Tx, details: Omit<DetailSaisi, 'cle'>[], rubriqueDe: Map<string, number>, debut = 0): Promise<void> {
  await tx.detailAnnonce.createMany({ data: details.map(({ rubriques, ...d }, i) => ({ ...d, rubriqueIds: rubriques.map(c => rubriqueDe.get(c)!), position: debut + i })) });
}

// remplace rubriques et détails : possible tant qu'aucune annonce ne s'en sert
export async function poserDepart(depart: TypeCatalogue): Promise<void> {
  const d = DEPARTS[depart];
  await ecrire(async tx => {
    if (await tx.annonce.count()) throw new Refus('Des annonces existent déjà : le type de catalogue ne se change plus.', 409);
    await tx.detailAnnonce.deleteMany(); await tx.rubriqueAnnonce.deleteMany();
    const creees = await tx.rubriqueAnnonce.createManyAndReturn({ data: d.rubriques.map((nom, position) => ({ nom, position })) });
    await creerDetails(tx, d.details, new Map(creees.map(r => [r.nom, r.id])));
    return { depart, titre: d.titre, phrase: d.phrase };
  });
}

// au démarrage : catalogue préparé au type de site.json ; avec des annonces, l'ancien type est gardé (leurs prix et leurs détails en dépendent)
export async function preparerCatalogue(type = typeCatalogue): Promise<void> {
  const actuel = pageAnnonces()?.depart;
  if (actuel === type) return;
  if (await prisma.annonce.count()) console.warn(`site.json : catalogue « ${type} » ignoré, des annonces de type « ${actuel} » existent. Supprimez-les pour changer de type.`);
  else await poserDepart(type);
}

export async function enregistrerReglages(b: Record<string, unknown>): Promise<void> {
  const s = lireReglages(b);
  await ecrire(async tx => {
    const page = await tx.reglage.findUnique({ where: { cle: CLE } });
    const depart = page && JSON.parse(page.valeur).depart;
    if (!estCatalogue(depart)) throw new Refus(PAS_PRET, 409);
    // chaque ligne en base doit être gardée ou supprimée exprès : sinon, un réglage ajouté entre-temps par quelqu'un d'autre disparaîtrait
    const enBase = { rubriques: await tx.rubriqueAnnonce.findMany({ select: { id: true } }), details: await tx.detailAnnonce.findMany({ select: { id: true } }) };
    for (const l of ['rubriques', 'details'] as const) {
      const connus = new Set(enBase[l].map(x => String(x.id))), gardes = new Set(s[l].map(x => x.cle).filter(c => /^\d+$/.test(c))), retires = new Set(s.supprimes[l].map(String));
      if ([...gardes].some(c => !connus.has(c)) || [...connus].some(c => !gardes.has(c) && !retires.has(c))) throw new Refus('Ces réglages ont été modifiés entre-temps par une autre personne : rechargez la page, puis refaites vos changements.', 409);
    }
    const garde = (l: 'rubriques' | 'details') => s[l].filter(x => /^\d+$/.test(x.cle)).map(x => Number(x.cle));
    await tx.rubriqueAnnonce.deleteMany({ where: { id: { notIn: garde('rubriques') } } });   // ses annonces restent, sans rubrique
    const retires = enBase.details.map(d => d.id).filter(id => !garde('details').includes(id));
    if (retires.length) await tx.$executeRaw`UPDATE annonces SET valeurs = valeurs - ${retires.map(String)}::text[]`;
    await tx.detailAnnonce.deleteMany({ where: { id: { in: retires } } });

    const rubriqueDe = new Map<string, number>();
    for (const [position, { cle, nom }] of s.rubriques.entries()) {
      const data = { nom, position };
      rubriqueDe.set(cle, /^\d+$/.test(cle) ? (await tx.rubriqueAnnonce.update({ where: { id: Number(cle) }, data })).id : (await tx.rubriqueAnnonce.create({ data })).id);
    }
    for (const [position, { cle, rubriques, ...d }] of s.details.entries()) {
      if (/^\d+$/.test(cle)) await tx.detailAnnonce.update({ where: { id: Number(cle) }, data: { ...d, rubriqueIds: rubriques.map(c => rubriqueDe.get(c)!), position } });
      else await creerDetails(tx, [{ ...d, rubriques }], rubriqueDe, position);
    }
    return { depart, titre: s.titre, phrase: s.phrase };
  });
}

// ==== annonces ====
// ce qui se lit d'une annonce (valeurs, prix, vignette) : un seul fichier pour le serveur, la gestion et la page publique
export type DetailLu = { id: number; nom: string; type: string; unite: string; choix: string[]; rubriqueIds: number[]; surVignette: boolean; dansFiltres: boolean };
export type ReglagesLus = { location: boolean; rubriques: { id: number; nom: string }[]; details: DetailLu[] };
export type AnnonceLue = { titre: string; rubriqueId: number | null; offre: string; prixVente: number | null; prixLoyer: number | null; periode: string; reservee: boolean; aLaUne?: boolean; valeurs: Record<string, unknown>; photo?: string | null; lien?: string };
export const carteAnnonce = createRequire(import.meta.url)(join(config.root, 'assets/js/carte-annonce.js')) as {
  esc(s: unknown): string; milliers(n: number): string; dollars(n: number): string; concerne(d: DetailLu, a: AnnonceLue): boolean; reponses(d: DetailLu, a: AnnonceLue): string[]; valeur(d: DetailLu, a: AnnonceLue): string;
  prix(R: ReglagesLus, a: AnnonceLue): { nom: string; texte: string }[]; prixHtml(R: ReglagesLus, a: AnnonceLue): string; caracs(R: ReglagesLus, a: AnnonceLue): string; photo(a: AnnonceLue): string; vignette(R: ReglagesLus, a: AnnonceLue): string;
  outils(c: { rubriques: { v: string; nom: string; actif: boolean }[]; criteres: { cle: string; nom: string; v: string; options?: [string, string][] }[]; total: number; tri: string }): string;
};
export const PHOTOS_MAX = 12, PHOTO_MAX_MO = 3;
const ANNONCES_MAX = 500, TITRE_ANNONCE_MAX = 90, TEXTE_MAX = 3000, VALEUR_MAX = 80, NOMBRE_MAX = 2_000_000_000;
const PRIX_MAX = 99_999_999;   // celui des devis et factures (routes/compta.ts, MONTANT_MAX) : un prix d’annonce s’y reporte
const OFFRES = ['vente', 'location', 'deux'], PERIODES = ['jour', 'semaine', 'mois'];

// nombre saisi (« 1 250 000 ») ; vide = null
function entierSaisi(v: unknown, quoi: string, max = NOMBRE_MAX, unite = ''): number | null {
  const s = String(v ?? '').replace(/\s/g, '');
  if (!s) return null;
  if (!/^\d+$/.test(s)) throw new Refus(`${quoi} : écrivez un nombre entier, sans virgule ni symbole.`);
  if (Number(s) > max) throw new Refus(`${quoi} : ${carteAnnonce.milliers(max)}${unite} au plus.`);
  return Number(s);
}
// saisie d'une annonce (fonction pure, testée) : ne garde que ce que ses rubrique, offre et détails demandent
export function lireAnnonce(b: Record<string, unknown>, R: ReglagesLus) {
  const titre = court(b.titre), description = (typeof b.texte === 'string' ? b.texte : '').replace(/\r\n?/g, '\n').trim();
  if (!titre) throw new Refus('Donnez un nom à l’annonce.');
  if (titre.length > TITRE_ANNONCE_MAX) throw new Refus(`Le nom tient en ${TITRE_ANNONCE_MAX} caractères au plus.`);
  if (description.length > TEXTE_MAX) throw new Refus(`La description tient en ${carteAnnonce.milliers(TEXTE_MAX)} caractères au plus.`);
  const rubriqueId = b.rubriqueId == null ? null : Number(b.rubriqueId);
  if (rubriqueId !== null && !R.rubriques.some(r => r.id === rubriqueId)) throw new Refus('Cette rubrique n’existe plus : rechargez la page.', 409);
  const offre = R.location ? OFFRES.find(o => o === b.offre) : 'vente', periode = PERIODES.find(p => p === b.periode) ?? 'semaine';
  if (!offre) throw new Refus('Choisissez vente, location ou les deux.');
  const prixDe = (v: unknown, quoi: string) => { const n = entierSaisi(v, quoi, PRIX_MAX, '\u00a0$'); if (n === 0) throw new Refus(`${quoi} : laissez vide pour afficher « Prix sur demande ».`); return n; };
  const saisies = (b.valeurs && typeof b.valeurs === 'object' ? b.valeurs : {}) as Record<string, unknown>, valeurs: Record<string, number | true | string | string[]> = {};
  for (const d of R.details) {
    if (d.rubriqueIds.length && !d.rubriqueIds.includes(rubriqueId ?? 0)) continue;
    const v = saisies[d.id];
    if (d.type === 'nombre') { const n = entierSaisi(v, d.nom); if (n !== null) valeurs[d.id] = n; }
    else if (d.type === 'ouinon') { if (v === true) valeurs[d.id] = true; }
    else if (d.type === 'choix') { const l = d.choix.filter(c => Array.isArray(v) && v.includes(c)); if (l.length) valeurs[d.id] = l; }
    else { const t = court(v); if (t.length > VALEUR_MAX) throw new Refus(`${d.nom} : ${VALEUR_MAX} caractères au plus.`); if (t) valeurs[d.id] = t; }
  }
  return {
    titre, texte: description, rubriqueId, offre, periode, valeurs,
    prixVente: offre === 'location' ? null : prixDe(b.prixVente, R.location ? 'Prix de vente' : 'Prix'), prixLoyer: offre === 'vente' ? null : prixDe(b.prixLoyer, 'Loyer'),
    reservee: b.reservee === true, masquee: b.masquee === true, aLaUne: b.aLaUne === true,
  };
}

const AVEC_PHOTOS = { photos: { orderBy: { position: 'asc' }, select: { id: true, url: true, urlMini: true } } } as const;
export const listerAnnonces = () => prisma.annonce.findMany({ orderBy: [{ creeLe: 'desc' }, { id: 'desc' }], omit: { creeLe: true, aLaUneLe: true }, include: AVEC_PHOTOS });
// décorateurs proposés : fiches actives, et ceux que des annonces nomment encore après leur départ (leur nom ne s'affiche plus sur le site)
// sans le droit d'écrire (tous = false), rien à proposer : seuls ceux que les annonces nomment, pour les afficher
export async function decorateurs(tous: boolean) {
  if (reglagesPresents().location) return [];
  const nommes = (await prisma.annonce.findMany({ where: { decorateurId: { not: null } }, distinct: ['decorateurId'], select: { decorateurId: true } })).map(a => a.decorateurId!);
  return (await prisma.employe.findMany({ where: { OR: [...(tous ? [{ statut: 'actif' }] : []), { id: { in: nommes } }] }, orderBy: [{ prenom: 'asc' }, { nom: 'asc' }], select: { id: true, prenom: true, nom: true, statut: true } }))
    .map(e => ({ id: e.id, nom: `${e.prenom} ${e.nom}`.trim(), parti: e.statut !== 'actif' }));
}
// catalogue public : annonces visibles, les plus récentes d'abord, sans leur texte ; null tant que le catalogue n'est pas réglé
export async function cataloguePublic() {
  const page = pageAnnonces();
  if (!page) return null;
  const [rubriques, details, lues] = await Promise.all([
    prisma.rubriqueAnnonce.findMany({ orderBy: { position: 'asc' }, select: { id: true, nom: true } }),
    prisma.detailAnnonce.findMany({ orderBy: { position: 'asc' } }),
    prisma.annonce.findMany({ where: { masquee: false }, orderBy: [{ creeLe: 'desc' }, { id: 'desc' }], omit: { texte: true, decorateurId: true }, include: { photos: { ...AVEC_PHOTOS.photos, take: 1 } } }),
  ]);
  return {
    R: { titre: page.titre, phrase: page.phrase, location: DEPARTS[page.depart].location, rubriques, details },
    annonces: lues.map(({ photos: [p], valeurs, ...a }) => ({ ...a, valeurs: valeurs as Record<string, unknown>, photo: p?.urlMini ?? null, photoGrande: p?.url ?? null, lien: `/annonce.html?id=${a.id}` })),
  };
}
// ce que la page d'une annonce montre de plus que sa vignette ; le décorateur n'est nommé que tant qu'il fait partie de l'équipe
export async function complementAnnonce(id: number) {
  const a = await prisma.annonce.findFirst({ where: { id, masquee: false }, select: { texte: true, decorateurId: true, ...AVEC_PHOTOS } });
  if (!a) return null;
  const e = a.decorateurId === null ? null : await prisma.employe.findFirst({ where: { id: a.decorateurId, statut: 'actif' }, select: { prenom: true, nom: true } });
  return { texte: a.texte, photos: a.photos, decorateur: e ? `${e.prenom} ${e.nom}`.trim() : null };
}
// page Demandes : l'annonce d'où part un message (demandes.ts) ; rien si le module est éteint
export const annonceEnLigne = async (id: number) => (moduleActif('annonces') && Number.isInteger(id) && id < 2 ** 31 ? prisma.annonce.findFirst({ where: { id, masquee: false }, select: { id: true, titre: true, reservee: true } }) : null);
export async function annoncesCitees(numeros: number[]) {
  const page = pageAnnonces(), location = !!page && DEPARTS[page.depart].location, R: ReglagesLus = { location, rubriques: [], details: [] };
  const lues = page && moduleActif('annonces') && numeros.length ? await prisma.annonce.findMany({ where: { id: { in: [...new Set(numeros)] } }, omit: { texte: true, valeurs: true }, include: { photos: { ...AVEC_PHOTOS.photos, take: 1 } } }) : [];
  return new Map(lues.map(a => [a.id, {
    id: a.id, titre: a.titre, reservee: a.reservee, photo: a.photos[0]?.urlMini ?? null, location, offre: a.offre, periode: a.periode, prixVente: a.prixVente, prixLoyer: a.prixLoyer,
    prix: carteAnnonce.prix(R, { ...a, valeurs: {} }),
  }]));
}
export async function definirReservee(id: number, reservee: unknown): Promise<void> {
  if (typeof reservee !== 'boolean') throw new Refus('Choisissez Disponible ou Réservé.');
  if (!(await prisma.annonce.updateMany({ where: { id }, data: { reservee } })).count) throw new Refus('Cette annonce a été supprimée entre-temps.', 404);
}
function reglagesPresents() {
  const page = pageAnnonces();
  if (!page) throw new Refus(PAS_PRET, 409);
  return DEPARTS[page.depart];
}

// création (id nul) ou modification ; photos : nouvel ordre, photosRetirees : à effacer. Une photo absente des deux a été ajoutée
// entre-temps par quelqu'un d'autre : elle reste, à la fin. majLe : celui lu à l'ouverture, refus si l'annonce a changé depuis.
export async function enregistrerAnnonce(id: number | null, b: Record<string, unknown>): Promise<{ id: number; majLe: Date }> {
  const { location } = reglagesPresents();
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('annonces'))`;   // réglages figés pendant l'écriture ; une seule annonce à la une par rubrique
    const [rubriques, details] = [await tx.rubriqueAnnonce.findMany(), await tx.detailAnnonce.findMany()];
    const avant = id === null ? null : await tx.annonce.findUnique({ where: { id }, include: { photos: { ...AVEC_PHOTOS.photos, select: { id: true, position: true } } } });
    if (id !== null && !avant) throw new Refus('Cette annonce a été supprimée entre-temps.', 404);
    if (id === null && await tx.annonce.count() >= ANNONCES_MAX) throw new Refus(`${ANNONCES_MAX} annonces au plus : supprimez celles qui ne servent plus.`);
    const decorateurId = location || !b.decorateurId ? null : Number(b.decorateurId);
    if (decorateurId !== null && decorateurId !== avant?.decorateurId && !await tx.employe.count({ where: { id: decorateurId, statut: 'actif' } })) throw new Refus('Ce décorateur ne fait plus partie de l’équipe : choisissez quelqu’un d’autre.', 409);
    const lue = { ...lireAnnonce(b, { location, rubriques, details }), decorateurId }, data = { ...lue, aLaUneLe: lue.aLaUne ? (avant?.aLaUne && avant.aLaUneLe) || new Date() : null };
    // contenu déjà identique : rien à écraser (nouvel essai après une réponse perdue)
    if (avant && b.majLe !== undefined && b.majLe !== avant.majLe.toISOString() && !Object.entries(lue).every(([k, v]) => isDeepStrictEqual(v, avant[k as keyof typeof avant])))
      throw new Refus('Cette annonce a été modifiée entre-temps : fermez la fiche, rouvrez-la pour voir la version actuelle, puis refaites vos changements.', 409);
    if (data.aLaUne) await tx.annonce.updateMany({ where: { aLaUne: true, rubriqueId: data.rubriqueId, ...(id !== null && { id: { not: id } }) }, data: { aLaUne: false, aLaUneLe: null } });
    const rendu = { id: true, majLe: true } as const;
    if (!avant) return tx.annonce.create({ data, select: rendu });
    const apres = await tx.annonce.update({ where: { id: avant.id }, data, select: rendu });
    const retirees = ids(b.photosRetirees), ordre = ids(b.photos);
    await retirerPhotos(tx, { annonceId: avant.id, id: { in: retirees } });
    const restantes = avant.photos.map(p => p.id).filter(x => !retirees.includes(x)), rang = (x: number) => { const i = ordre.indexOf(x); return i < 0 ? ordre.length + restantes.indexOf(x) : i; };
    for (const [position, photo] of [...restantes].sort((x, y) => rang(x) - rang(y)).entries())
      if (avant.photos.find(p => p.id === photo)!.position !== position) await tx.photoAnnonce.update({ where: { id: photo }, data: { position } });
    return apres;
  });
}
// fichiers effacés par la tâche de nettoyage (images-retirees.ts)
async function retirerPhotos(tx: Tx, where: Prisma.PhotoAnnonceWhereInput): Promise<void> {
  const photos = await tx.photoAnnonce.findMany({ where });
  if (!photos.length) return;
  await tx.imageRetiree.createMany({ data: photos.map(({ cle, url, cleMini, urlMini }) => ({ cle, url, cleMini, urlMini })) });
  await tx.photoAnnonce.deleteMany({ where: { id: { in: photos.map(p => p.id) } } });
}
export async function supprimerAnnonce(id: number): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM annonces WHERE id = ${id} FOR UPDATE`;   // même verrou que l'ajout de photos : aucune orpheline
    await retirerPhotos(tx, { annonceId: id });
    if (!(await tx.annonce.deleteMany({ where: { id } })).count) throw new Refus('Cette annonce a déjà été supprimée.', 404);
  });
}
// photos reçues, ajoutées à la fin dans l'ordre d'envoi ; tout ou rien
export async function ajouterPhotos(annonceId: number, fichiers: Express.Multer.File[]): Promise<number[]> {
  if (!fichiers.length) throw new Refus('Aucune image (jpg, png ou webp).');
  const place = async (db: Tx) => {
    const a = await db.annonce.findUnique({ where: { id: annonceId }, select: { photos: { select: { position: true } } } });
    if (!a) throw new Refus('Cette annonce a été supprimée entre-temps.', 404);
    if (a.photos.length + fichiers.length > PHOTOS_MAX) throw new Refus(`${PHOTOS_MAX} photos au plus par annonce.`);
    return Math.max(-1, ...a.photos.map(p => p.position)) + 1;
  };
  await place(prisma);   // refusé avant de traiter les images
  const images: ImageEnregistree[] = [];
  try {
    for (const f of fichiers) images.push(await enregistrerImage('annonces', f));
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM annonces WHERE id = ${annonceId} FOR UPDATE`;
      const debut = await place(tx), creees: number[] = [];
      for (const [i, image] of images.entries()) {
        creees.push((await tx.photoAnnonce.create({ data: { annonceId, cle: image.cle, url: image.url, cleMini: image.cleMini, urlMini: image.urlMini, position: debut + i } })).id);
        await confirmerEnvoi(tx, image);
      }
      return creees;
    });
  } catch (e) {
    for (const { cle, url, cleMini, urlMini } of images) await prisma.imageRetiree.create({ data: { cle, url, cleMini, urlMini } }).catch(() => {});
    throw e;
  }
}
