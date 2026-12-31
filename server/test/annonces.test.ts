// ENTREPRISE — annonces (annonces.ts) : réglages du catalogue. La lecture est pure ; l'enregistrement tourne sur la base réelle,
// sautée si le catalogue y est déjà réglé (rien de réel n'est touché), et tout est retiré à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerReglages, definirReglage } from '../src/socle/reglages.js';
import { ajouterPhotos, carteAnnonce, decorateurs, enregistrerAnnonce, enregistrerReglages, lireAnnonce, lireReglages, listerAnnonces, poserDepart, preparerCatalogue, reglagesAnnonces, cataloguePublic, complementAnnonce, supprimerAnnonce, type AnnonceLue, type ReglagesLus } from '../src/entreprise/annonces.js';
import { annonceAbsenteHtml, aVoirAussi, catalogueHtml, ficheHtml, filtrer, injecterAnnonces, lireFiltres, type AnnoncePublique } from '../src/entreprise/annonces-vitrine.js';

const detail = { cle: 'n1', nom: 'Garage', type: 'nombre', unite: 'places', choix: ['x'], rubriques: ['1'], surVignette: true, dansFiltres: true };
const bon = { titre: ' Nos  biens ', phrase: '', rubriques: [{ cle: '1', nom: 'Maisons' }], details: [detail] };

test('lireReglages : textes nettoyés, chaque type ne garde que ce qui le concerne', () => {
  const s = lireReglages(bon);
  assert.equal(s.titre, 'Nos biens');
  assert.deepEqual(s.details[0], { ...detail, choix: [] });
  const de = (plus: object) => lireReglages({ ...bon, details: [{ ...detail, ...plus }] }).details[0]!;
  assert.deepEqual(de({ type: 'choix', choix: ['Mer', ' mer ', '', 'Ville'] }), { ...detail, type: 'choix', unite: '', choix: ['Mer', 'Ville'] });
  assert.equal(de({ type: 'texte' }).dansFiltres, false);
});
test('lireReglages : refus clairs', () => {
  const refus: [object, RegExp][] = [
    [{ titre: ' ' }, /titre/], [{ titre: 'a'.repeat(41) }, /40/], [{ phrase: 'a'.repeat(161) }, /160/],
    [{ rubriques: [{ cle: '1', nom: '' }] }, /chaque rubrique/], [{ rubriques: [{ cle: '1', nom: 'Maisons' }, { cle: '2', nom: 'maisons' }] }, /Deux rubriques/],
    [{ rubriques: Array.from({ length: 21 }, (_, i) => ({ cle: `n${i}`, nom: `r${i}` })) }, /20 rubriques/],
    [{ details: [{ ...detail, type: 'autre' }] }, /équipe remplit/], [{ details: [{ ...detail, type: 'choix', choix: [] }] }, /au moins une réponse/],
    [{ details: [{ ...detail, rubriques: ['99'] }] }, /rechargez/], [{ details: [detail, { ...detail, nom: 'Autre' }] }, /rechargez/],
  ];
  for (const [plus, motif] of refus) assert.throws(() => lireReglages({ ...bon, ...plus }), motif, JSON.stringify(plus).slice(0, 80));
});

const D = (id: number, nom: string, type: string, plus: object = {}) => ({ id, nom, type, unite: '', choix: [], rubriqueIds: [], surVignette: true, dansFiltres: false, ...plus });
const R: ReglagesLus = { location: true, rubriques: [{ id: 1, nom: 'Maisons' }, { id: 2, nom: 'Garages' }], details: [
  D(10, 'Places', 'nombre', { unite: 'places' }), D(11, 'Secteur', 'choix', { choix: ['Mer', 'Ville'] }), D(12, 'Meublé', 'ouinon', { rubriqueIds: [1] }), D(13, 'Étage', 'nombre'), D(14, 'Note', 'texte')] };
test('lireAnnonce : ne garde que ce que l’offre, la rubrique et les détails demandent', () => {
  const b = { titre: ' Villa ', texte: 'a\r\nb ', rubriqueId: 2, offre: 'location', prixVente: '100', prixLoyer: '9 500', periode: 'mois', valeurs: { 10: '1 000', 11: ['Ville', 'Pluton', 'Mer'], 12: true, 14: '  bien  ', 99: 'x' }, reservee: true };
  assert.deepEqual(lireAnnonce(b, R), { titre: 'Villa', texte: 'a\nb', rubriqueId: 2, offre: 'location', periode: 'mois', prixVente: null, prixLoyer: 9500, valeurs: { 10: 1000, 11: ['Mer', 'Ville'], 14: 'bien' }, reservee: true, masquee: false, aLaUne: false });
  assert.equal(lireAnnonce({ ...b, rubriqueId: 1 }, R).valeurs[12], true);
  assert.equal(lireAnnonce({ ...b, offre: 'location', prixVente: '100' }, { ...R, location: false }).offre, 'vente');
  const refus: [object, RegExp][] = [[{ titre: '' }, /nom/], [{ rubriqueId: 9 }, /rubrique/], [{ offre: 'don' }, /vente, location/], [{ prixLoyer: '12,5' }, /Loyer/], [{ prixLoyer: 0 }, /Prix sur demande/], [{ prixLoyer: '100 000 000' }, /Loyer : 99\u00a0999\u00a0999\u00a0\$ au plus/], [{ prixLoyer: '9999999999999' }, /99\u00a0999\u00a0999/], [{ valeurs: { 10: 'dix' } }, /Places/], [{ valeurs: { 14: 'a'.repeat(81) } }, /80/], [{ texte: 'a'.repeat(3001) }, /3\u00a0000/]];
  for (const [plus, motif] of refus) assert.throws(() => lireAnnonce({ ...b, ...plus }, R), motif, JSON.stringify(plus).slice(0, 60));
  const haut = lireAnnonce({ ...b, offre: 'deux', prixVente: '99 999 999', valeurs: { 10: '100 000 000' } }, R);
  assert.equal(haut.prixVente, 99_999_999); assert.equal(haut.valeurs[10], 100_000_000, 'les détails gardent leur plafond');
  assert.throws(() => lireAnnonce({ ...b, offre: 'vente', prixVente: 100_000_000 }, R), /Prix de vente : 99/);
});
test('carte-annonce.js : prix, valeurs périmées ignorées, textes échappés', () => {
  const a: AnnonceLue = { titre: '<b>Villa</b>', rubriqueId: 1, offre: 'deux', prixVente: 1250000, prixLoyer: null, periode: 'semaine', reservee: true, valeurs: { 10: 4, 11: ['Pluton', 'Ville'], 12: true, 13: 3, 14: 12 } };
  assert.deepEqual(carteAnnonce.prix(R, a), [{ nom: 'Vente', texte: '1\u00a0250\u00a0000\u00a0$' }, { nom: 'Location', texte: 'Prix sur demande' }]);
  assert.equal(carteAnnonce.caracs(R, a), '<span>4\u00a0places</span><span>Ville</span><span>Meublé</span><span>Étage\u00a0: 3</span>');
  assert.equal(carteAnnonce.valeur(R.details[0]!, { ...a, valeurs: { 10: 1 } }), '1\u00a0place');
  assert.match(carteAnnonce.vignette(R, a), /&#60;b&#62;Villa/); assert.match(carteAnnonce.vignette(R, a), /Réservé/);
});

// ---- pages publiques ----
const C = { ...R, titre: 'Nos <biens>', phrase: '', details: R.details.map(d => ({ ...d, dansFiltres: d.type !== 'texte' })) };
const A = (id: number, plus: Partial<AnnoncePublique> = {}): AnnoncePublique => ({ id, titre: `A${id}`, rubriqueId: 1, offre: 'vente', prixVente: null, prixLoyer: null, periode: 'jour', reservee: false, valeurs: {}, aLaUne: false, photo: null, lien: `/annonce.html?id=${id}`, ...plus });
const L = [A(1, { prixVente: 500, valeurs: { 10: 4, 11: ['Mer'], 12: true } }), A(2, { offre: 'deux', prixVente: 900, prixLoyer: 700, periode: 'semaine', aLaUne: true, valeurs: { 10: 2 } }), A(3, { offre: 'location', prixLoyer: 90, rubriqueId: 2, valeurs: { 11: ['Mer', 'Ville'] } }), A(4)];
const trouve = (q: Record<string, unknown>) => filtrer([...L], lireFiltres(C, q)).map(a => a.id);
test('catalogue public : filtres de l’adresse, tri, valeurs inconnues ignorées', () => {
  assert.deepEqual(trouve({}), [1, 2, 3, 4]);
  assert.deepEqual(trouve({ rubrique: '2' }), [3]);
  assert.deepEqual(trouve({ offre: 'location' }), [2, 3]);
  assert.deepEqual(trouve({ d11: 'Mer' }), [1, 3]); assert.deepEqual(trouve({ d10: '3' }), [1]); assert.deepEqual(trouve({ d12: '1' }), [1]);
  assert.deepEqual(trouve({ d12: '1', rubrique: '2' }), [3], 'un détail réservé aux maisons ne filtre pas les garages');
  assert.deepEqual(trouve({ rubrique: '99', d11: 'Pluton', d10: "1' OR 1", offre: ['vente'], tri: { a: 1 } }), [1, 2, 3, 4]);
  assert.deepEqual(trouve({ tri: 'prix' }), [3, 1, 2, 4], 'prix sur demande en dernier');
  assert.deepEqual(trouve({ tri: 'prix', offre: 'location' }), [3, 2], 'loyers comparés au jour : 90 puis 100');
});
test('catalogue public : à la une hors filtres, pages, textes échappés', () => {
  const html = catalogueHtml(C, L, {});
  assert.match(html, /class="an-une"/); assert.equal(html.match(/<article class="an-carte/g)!.length, 3); assert.match(html, /4 annonces/);
  assert.match(catalogueHtml(C, L, { rubrique: '1' }), /class="an-une"/, 'mise en avant aussi dans sa rubrique');
  for (const q of [{ rubrique: '2' }, { rubrique: '1', tri: 'prix' }, { rubrique: '1', offre: 'vente' }]) assert.doesNotMatch(catalogueHtml(C, L, q), /class="an-une"/, JSON.stringify(q));
  // une par rubrique : la dernière choisie en grand, l'autre étiquetée dans la grille
  const deux = L.map(a => ({ ...a, aLaUne: a.id === 2 || a.id === 3, aLaUneLe: a.id === 3 ? new Date(2) : new Date(1) })), tout = catalogueHtml(C, deux, {});
  assert.equal(tout.match(/class="an-une"/g)!.length, 1); assert.match(tout, /<h2>A3<\/h2>/); assert.equal(tout.match(/an-etat--une/g)!.length, 1);
  assert.match(catalogueHtml(C, deux, { rubrique: '1' }), /<h2>A2<\/h2>/);
  assert.ok(html.indexOf('data-filtre="d12"') > html.indexOf('data-filtre="d13"'), 'un oui / non suit les listes'); assert.doesNotMatch(html, /data-vider/);
  assert.match(catalogueHtml(C, L, { d12: '1', tri: 'prix' }), /Filtres\u00a0\(1\)[^]*data-vider/, 'le tri ne compte pas comme un filtre');
  assert.match(catalogueHtml(C, L, { d10: '400' }), /Aucune annonce ne correspond/); assert.match(catalogueHtml(C, [], {}), /pour le moment/);
  const beaucoup = Array.from({ length: 50 }, (_, i) => A(i + 1)), page = (q: Record<string, unknown>) => catalogueHtml(C, beaucoup, q);
  assert.equal(page({}).match(/<article/g)!.length, 24); assert.equal(page({ page: '3' }).match(/<article/g)!.length, 2); assert.match(page({ page: '99' }), /Page 3 sur 3/); assert.match(page({ page: '-1' }), /Page 1 sur 3/);
  assert.match(page({ rubrique: '1', x: '"><b>' }), /href="\?rubrique=1&#38;x=%22%3E%3Cb%3E&#38;page=2"/);
  assert.match(injecterAnnonces('<section id="annonces" data-si-annonces hidden><div class="wrap" id="annonces-contenu"></div></section>', C, L), /^<section id="annonces"><div.*Nos &#60;biens&#62;/);
  assert.match(injecterAnnonces('<section data-si-annonces hidden>', C, []), /hidden/);
});
test('page d’une annonce : détails, décorateur, paragraphes, annonces proches', () => {
  const html = ficheHtml(C, { ...L[0]!, texte: 'Un\n<b>\n\nDeux', photos: [{ url: '/a', urlMini: '/am' }, { url: '/b', urlMini: '/bm' }], decorateur: 'Zoé' }, aVoirAussi(L, L[0]!), 'CONTACT');
  assert.match(html, /<p>Un<br>&#60;b&#62;<\/p><p>Deux<\/p>/); assert.match(html, /Photo 2 sur 2/); assert.match(html, /<dt>Décorateur<\/dt><dd>Zoé/); assert.match(html, /<dt>Meublé<\/dt><dd>Oui/); assert.match(html, /CONTACT/);
  assert.doesNotMatch(ficheHtml(C, { ...L[0]!, reservee: true, texte: '', photos: [], decorateur: null }, [], 'CONTACT'), /CONTACT/, 'réservée : plus de contact');
  assert.deepEqual(aVoirAussi(L, L[2]!).map(a => a.id), [1, 2, 4]); assert.deepEqual(aVoirAussi(L, L[0]!).map(a => a.id), [2, 4, 3]);
  assert.match(annonceAbsenteHtml(C), /Nos &#60;biens&#62;/);
});

await chargerReglages();
const libre = (await reglagesAnnonces()).depart === null && await prisma.annonce.count() + await prisma.rubriqueAnnonce.count() + await prisma.detailAnnonce.count() === 0;
after(async () => {
  if (libre) { await prisma.annonce.deleteMany(); await prisma.detailAnnonce.deleteMany(); await prisma.rubriqueAnnonce.deleteMany(); await definirReglage('annonces.page', null); }
  await prisma.$disconnect();
});
test('réglages : départ, enregistrement, suppression sans perdre d’annonce, conflit refusé', { skip: !libre && 'catalogue déjà réglé dans cette base' }, async () => {
  type R = { titre: string; phrase: string; location: boolean; rubriques: { id: number; nom: string; annonces: number }[]; details: { id: number; nom: string; type: string; unite: string; choix: string[]; rubriqueIds: number[] }[] };
  const lire = async () => await reglagesAnnonces() as unknown as R;
  const corps = (r: R) => ({ titre: r.titre, phrase: r.phrase, rubriques: r.rubriques.map(x => ({ cle: String(x.id), nom: x.nom })), details: r.details.map(d => ({ ...d, cle: String(d.id), rubriques: d.rubriqueIds.map(String) })), supprimes: { rubriques: [] as number[], details: [] as number[] } });
  await assert.rejects(enregistrerReglages(bon), /pas pu être préparé/);
  await preparerCatalogue('decoration');
  assert.equal((await lire()).location, false);
  await preparerCatalogue('immobilier');
  const r = await lire();
  assert.equal(r.location, true);
  const [maisons, appartements] = r.rubriques, garage = r.details.find(d => d.nom === 'Places de garage')!, coffre = r.details.find(d => d.nom === 'Coffre')!;
  const a = await prisma.annonce.create({ data: { titre: 'zz-test', rubriqueId: maisons!.id, valeurs: { [garage.id]: 2, [coffre.id]: 500 } } });
  await assert.rejects(poserDepart('decoration'), /annonces existent/);
  await preparerCatalogue('decoration');
  assert.equal((await lire()).location, true, 'le type en place est gardé tant qu’il y a des annonces');

  // une ligne en base absente de l'envoi sans suppression explicite : quelqu'un d'autre l'a ajoutée
  const oubli = corps(r); oubli.details.pop();
  await assert.rejects(enregistrerReglages(oubli), /entre-temps/);

  // noms échangés, rubrique et détail retirés, nouveau détail relié à une rubrique créée dans le même envoi
  const c = corps(r);
  c.rubriques = [{ cle: 'n1', nom: 'Terrains' }, ...c.rubriques.filter(x => x.cle !== String(maisons!.id))];
  c.supprimes.rubriques = [maisons!.id]; c.supprimes.details = [garage.id];
  c.details = c.details.filter(d => d.id !== garage.id).map(d => ({ ...d, rubriques: d.rubriques.filter(x => x !== String(maisons!.id)) }));
  c.details.push({ ...c.details[0]!, cle: 'n2', nom: 'Surface', type: 'nombre', unite: 'm²', rubriques: ['n1'] });
  await enregistrerReglages(c);
  const apres = await lire(), annonce = await prisma.annonce.findUniqueOrThrow({ where: { id: a.id } });
  assert.deepEqual(apres.rubriques.map(x => x.nom), ['Terrains', 'Appartements', 'Bureaux et locaux', 'Garages']);
  assert.equal(apres.rubriques[1]!.id, appartements!.id);
  assert.deepEqual(apres.details.at(-1)!.rubriqueIds, [apres.rubriques[0]!.id]);
  assert.equal(annonce.rubriqueId, null);
  assert.deepEqual(annonce.valeurs, { [coffre.id]: 500 });
});

test('annonces : photos dans l’ordre choisi, à la une par rubrique, décorateur, suppression', { skip: !libre && 'catalogue déjà réglé dans cette base' }, async () => {
  await prisma.annonce.deleteMany();
  await poserDepart('decoration');
  const fiche = await prisma.employe.create({ data: { idUnique: 'zz-test-annonce', idUniqueNormalise: 'zz-test-annonce', prenom: 'Zz', nom: 'Test', gradeCle: 'zz', dateArrivee: new Date('2026-01-01') } });
  const cles = async () => (await listerAnnonces()).find(a => a.id === id)!.photos.map(p => p.id);
  const image = async (fond: string) => ({ buffer: await sharp({ create: { width: 8, height: 8, channels: 3, background: fond } }).png().toBuffer() }) as Express.Multer.File;
  const b = { titre: 'zz-test a', prixVente: 1000, aLaUne: true, decorateurId: fiche.id };
  const { id } = await enregistrerAnnonce(null, b), { id: autre } = await enregistrerAnnonce(null, { ...b, titre: 'zz-test b' });
  try {
    assert.deepEqual((await listerAnnonces()).filter(a => a.aLaUne).map(a => a.id), [autre]);
    const rubriques = await prisma.rubriqueAnnonce.findMany({ take: 1 });
    await enregistrerAnnonce(id, { ...b, rubriqueId: rubriques[0]!.id });
    assert.equal((await listerAnnonces()).filter(a => a.aLaUne).length, 2, 'une dans chaque rubrique');
    const date = async () => (await prisma.annonce.findUniqueOrThrow({ where: { id: autre } })).aLaUneLe!.getTime(), avant = await date();
    await enregistrerAnnonce(autre, { ...b, titre: 'zz-test b' });
    assert.equal(await date(), avant, 'une simple modification ne la fait pas repasser devant');
    // deux personnes parties du même état : la seconde n'écrase rien ; avec le majLe rendu, la même personne enchaîne
    const etat = { ...b, titre: 'zz-test b', majLe: (await listerAnnonces()).find(a => a.id === autre)!.majLe.toISOString() };
    const { majLe } = await enregistrerAnnonce(autre, { ...etat, prixVente: 2000 });
    await assert.rejects(enregistrerAnnonce(autre, etat), /modifiée entre-temps/);
    assert.equal((await listerAnnonces()).find(a => a.id === autre)!.prixVente, 2000);
    // réponse perdue : renvoyer le même contenu avec l'ancien majLe n'écrase rien, donc passe
    await enregistrerAnnonce(autre, { ...etat, prixVente: 2000 });
    await assert.rejects(enregistrerAnnonce(autre, { ...etat, majLe: majLe.toISOString() }), /entre-temps/);
    await enregistrerAnnonce(autre, { ...etat, majLe: (await listerAnnonces()).find(a => a.id === autre)!.majLe.toISOString() });
    const [p1, p2, p3] = await ajouterPhotos(id, [await image('red'), await image('green'), await image('blue')]);
    await assert.rejects(ajouterPhotos(id, Array(10).fill(await image('red'))), /12 photos/);
    await assert.rejects(ajouterPhotos(id, [await image('red'), { buffer: Buffer.from('non') } as Express.Multer.File]), /illisible/);
    assert.deepEqual(await cles(), [p1, p2, p3]);
    // p2 absente de l'envoi sans être retirée : ajoutée par quelqu'un d'autre, elle reste
    await enregistrerAnnonce(id, { ...b, photos: [p3, p1], photosRetirees: [] });
    assert.deepEqual(await cles(), [p3, p1, p2]);
    await enregistrerAnnonce(id, { ...b, photos: [p2, p3], photosRetirees: [p1] });
    assert.deepEqual(await cles(), [p2, p3]);
    // public : masquée, elle disparaît partout ; le décorateur n'est nommé que tant qu'il est là
    assert.equal((await complementAnnonce(id))!.decorateur, 'Zz Test'); assert.equal((await cataloguePublic())!.annonces.length, 2);
    await enregistrerAnnonce(id, { ...b, masquee: true });
    assert.equal(await complementAnnonce(id), null); assert.deepEqual((await cataloguePublic())!.annonces.map(a => a.id), [autre]);
    // parti : plus proposé à une autre annonce, gardé sur la sienne
    await prisma.employe.update({ where: { id: fiche.id }, data: { statut: 'inactif' } });
    assert.equal((await decorateurs(true)).find(d => d.id === fiche.id)!.parti, true);
    assert.deepEqual((await decorateurs(false)).map(d => d.id), [fiche.id], 'consultation seule : les nommés, rien d’autre');
    await enregistrerAnnonce(id, b); assert.equal((await complementAnnonce(id))!.decorateur, null);
    await assert.rejects(enregistrerAnnonce(null, b), /équipe/);
    const retirees = await prisma.imageRetiree.count();
    await supprimerAnnonce(id);
    assert.equal(await prisma.imageRetiree.count(), retirees + 2);
    await assert.rejects(supprimerAnnonce(id), /déjà/); await assert.rejects(enregistrerAnnonce(id, b), /supprimée/);
  } finally { await prisma.employe.delete({ where: { id: fiche.id } }); }
});
