// ENTREPRISE — annonces (annonces.ts) : réglages du catalogue. La lecture est pure ; l'enregistrement tourne sur la base réelle,
// sautée si le catalogue y est déjà réglé (rien de réel n'est touché), et tout est retiré à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerReglages, definirReglage } from '../src/socle/reglages.js';
import { enregistrerReglages, lireReglages, poserDepart, reglagesAnnonces } from '../src/entreprise/annonces.js';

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
