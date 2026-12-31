// ENTREPRISE — annonces (annonces.ts) : réglages du catalogue. La lecture est pure ; l'enregistrement tourne sur la base réelle,
// sautée si le catalogue y est déjà réglé (rien de réel n'est touché), et tout est retiré à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerReglages, definirReglage } from '../src/socle/reglages.js';
import { ajouterPhotos, carteAnnonce, decorateurs, enregistrerAnnonce, enregistrerReglages, lireAnnonce, lireReglages, listerAnnonces, poserDepart, reglagesAnnonces, supprimerAnnonce, type AnnonceLue, type ReglagesLus } from '../src/entreprise/annonces.js';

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
  const refus: [object, RegExp][] = [[{ titre: '' }, /nom/], [{ rubriqueId: 9 }, /rubrique/], [{ offre: 'don' }, /vente, location/], [{ prixLoyer: '12,5' }, /Loyer/], [{ prixLoyer: 0 }, /Prix sur demande/], [{ prixLoyer: '9999999999' }, /Loyer/], [{ valeurs: { 10: 'dix' } }, /Places/], [{ valeurs: { 14: 'a'.repeat(81) } }, /80/], [{ texte: 'a'.repeat(3001) }, /3\u00a0000/]];
  for (const [plus, motif] of refus) assert.throws(() => lireAnnonce({ ...b, ...plus }, R), motif, JSON.stringify(plus).slice(0, 60));
});
test('carte-annonce.js : prix, valeurs périmées ignorées, textes échappés', () => {
  const a: AnnonceLue = { titre: '<b>Villa</b>', rubriqueId: 1, offre: 'deux', prixVente: 1250000, prixLoyer: null, periode: 'semaine', reservee: true, valeurs: { 10: 4, 11: ['Pluton', 'Ville'], 12: true, 13: 3, 14: 12 } };
  assert.deepEqual(carteAnnonce.prix(R, a), [{ nom: 'Vente', texte: '1\u00a0250\u00a0000\u00a0$' }, { nom: 'Location', texte: 'Prix sur demande' }]);
  assert.equal(carteAnnonce.caracs(R, a), '<span>4\u00a0places</span><span>Ville</span><span>Meublé</span><span>Étage\u00a0: 3</span>');
  assert.match(carteAnnonce.vignette(R, a), /&#60;b&#62;Villa/); assert.match(carteAnnonce.vignette(R, a), /Réservé/);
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
  await assert.rejects(enregistrerReglages(bon), /point de départ/);
  await poserDepart('decoration');
  assert.equal((await lire()).location, false);
  await poserDepart('immobilier');
  const r = await lire();
  assert.equal(r.location, true);
  const [maisons, appartements] = r.rubriques, garage = r.details.find(d => d.nom === 'Places de garage')!, coffre = r.details.find(d => d.nom === 'Coffre')!;
  const a = await prisma.annonce.create({ data: { titre: 'zz-test', rubriqueId: maisons!.id, valeurs: { [garage.id]: 2, [coffre.id]: 500 } } });
  await assert.rejects(poserDepart('decoration'), /annonces existent/);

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

test('annonces : photos dans l’ordre choisi, à la une unique, décorateur, suppression', { skip: !libre && 'catalogue déjà réglé dans cette base' }, async () => {
  await prisma.annonce.deleteMany();
  await poserDepart('decoration');
  const fiche = await prisma.employe.create({ data: { idUnique: 'zz-test-annonce', idUniqueNormalise: 'zz-test-annonce', prenom: 'Zz', nom: 'Test', gradeCle: 'zz', dateArrivee: new Date('2026-01-01') } });
  const cles = async () => (await listerAnnonces()).find(a => a.id === id)!.photos.map(p => p.id);
  const image = async (fond: string) => ({ buffer: await sharp({ create: { width: 8, height: 8, channels: 3, background: fond } }).png().toBuffer() }) as Express.Multer.File;
  const b = { titre: 'zz-test a', prixVente: 1000, aLaUne: true, decorateurId: fiche.id };
  const id = await enregistrerAnnonce(null, b), autre = await enregistrerAnnonce(null, { ...b, titre: 'zz-test b' });
  try {
    assert.deepEqual((await listerAnnonces()).filter(a => a.aLaUne).map(a => a.id), [autre]);
    const [p1, p2, p3] = await ajouterPhotos(id, [await image('red'), await image('green'), await image('blue')]);
    await assert.rejects(ajouterPhotos(id, Array(10).fill(await image('red'))), /12 photos/);
    await assert.rejects(ajouterPhotos(id, [await image('red'), { buffer: Buffer.from('non') } as Express.Multer.File]), /illisible/);
    assert.deepEqual(await cles(), [p1, p2, p3]);
    // p2 absente de l'envoi sans être retirée : ajoutée par quelqu'un d'autre, elle reste
    await enregistrerAnnonce(id, { ...b, photos: [p3, p1], photosRetirees: [] });
    assert.deepEqual(await cles(), [p3, p1, p2]);
    await enregistrerAnnonce(id, { ...b, photos: [p2, p3], photosRetirees: [p1] });
    assert.deepEqual(await cles(), [p2, p3]);
    // parti : plus proposé à une autre annonce, gardé sur la sienne
    await prisma.employe.update({ where: { id: fiche.id }, data: { statut: 'inactif' } });
    assert.equal((await decorateurs()).find(d => d.id === fiche.id)!.parti, true);
    await enregistrerAnnonce(id, b);
    await assert.rejects(enregistrerAnnonce(null, b), /équipe/);
    const retirees = await prisma.imageRetiree.count();
    await supprimerAnnonce(id);
    assert.equal(await prisma.imageRetiree.count(), retirees + 2);
    await assert.rejects(supprimerAnnonce(id), /déjà/); await assert.rejects(enregistrerAnnonce(id, b), /supprimée/);
  } finally { await prisma.employe.delete({ where: { id: fiche.id } }); }
});
