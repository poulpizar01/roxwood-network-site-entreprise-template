// ENTREPRISE — annonces (module « annonces ») : catalogue de biens (agence immobilière) ou d'intérieurs (décorateur). Le même
// code pour les deux : ce que montre le catalogue (titre, rubriques, détails d'une annonce) se règle dans Annonces → Réglages.
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { chargerReglages, reglage } from '../socle/reglages.js';
import { Refus } from './refus.js';

export const TYPES_DETAIL = ['nombre', 'choix', 'ouinon', 'texte'] as const;
type TypeDetail = typeof TYPES_DETAIL[number];
export const LISTE_MAX = 20, CHOIX_MAX = 30, NOM_MAX = 40, UNITE_MAX = 20, TITRE_MAX = 40, PHRASE_MAX = 160;
const CLE = 'annonces.page';   // un seul réglage JSON : { depart, titre, phrase }

type Page = { depart: Depart; titre: string; phrase: string };
type DetailSaisi = { cle: string; nom: string; type: TypeDetail; unite: string; choix: string[]; rubriques: string[]; surVignette: boolean; dansFiltres: boolean };
export type ReglagesSaisis = { titre: string; phrase: string; rubriques: { cle: string; nom: string }[]; details: DetailSaisi[]; supprimes: { rubriques: number[]; details: number[] } };

// ---- points de départ : posés une fois, entièrement modifiables ensuite. location : une décoration se vend, elle ne se loue pas ----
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
export type Depart = keyof typeof DEPARTS;
const estDepart = (v: unknown): v is Depart => typeof v === 'string' && Object.hasOwn(DEPARTS, v);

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
  try { const p = JSON.parse(reglage(CLE) ?? 'null'); return estDepart(p?.depart) ? p : null; } catch { return null; }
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
export async function poserDepart(depart: unknown): Promise<void> {
  if (!estDepart(depart)) throw new Refus('Choisissez l’un des deux points de départ.');
  const d = DEPARTS[depart];
  await ecrire(async tx => {
    if (await tx.annonce.count()) throw new Refus('Des annonces existent déjà : le point de départ ne se change plus. Modifiez les rubriques et les détails.', 409);
    await tx.detailAnnonce.deleteMany(); await tx.rubriqueAnnonce.deleteMany();
    const creees = await tx.rubriqueAnnonce.createManyAndReturn({ data: d.rubriques.map((nom, position) => ({ nom, position })) });
    await creerDetails(tx, d.details, new Map(creees.map(r => [r.nom, r.id])));
    return { depart, titre: d.titre, phrase: d.phrase };
  });
}

export async function enregistrerReglages(b: Record<string, unknown>): Promise<void> {
  const s = lireReglages(b);
  await ecrire(async tx => {
    const page = await tx.reglage.findUnique({ where: { cle: CLE } });
    const depart = page && JSON.parse(page.valeur).depart;
    if (!estDepart(depart)) throw new Refus('Choisissez d’abord un point de départ.', 409);
    // chaque ligne en base doit être gardée ou supprimée exprès : sinon, un réglage ajouté entre-temps par quelqu'un d'autre disparaîtrait
    const enBase = { rubriques: await tx.rubriqueAnnonce.findMany({ select: { id: true } }), details: await tx.detailAnnonce.findMany({ select: { id: true } }) };
    for (const l of ['rubriques', 'details'] as const) {
      const connus = new Set(enBase[l].map(x => String(x.id))), gardes = new Set(s[l].map(x => x.cle).filter(c => /^\d+$/.test(c))), retires = new Set(s.supprimes[l].map(String));
      if ([...gardes].some(c => !connus.has(c)) || [...connus].some(c => !gardes.has(c) && !retires.has(c))) throw new Refus('Ces réglages ont été modifiés entre-temps par une autre personne : rechargez la page, puis refaites vos changements.', 409);
    }
    const garde = (l: 'rubriques' | 'details') => s[l].filter(x => /^\d+$/.test(x.cle)).map(x => Number(x.cle));
    await tx.rubriqueAnnonce.deleteMany({ where: { id: { notIn: garde('rubriques') } } });   // ses annonces restent, sans rubrique
    const retires = enBase.details.map(d => d.id).filter(id => !garde('details').includes(id));
    for (const id of retires) await tx.$executeRaw`UPDATE annonces SET valeurs = valeurs - ${String(id)}::text`;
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
