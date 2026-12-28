// ENTREPRISE — tombolas (tombola.ts) : tickets au palier, tirage (un lot au plus par personne, poids des tickets), ressemblance
// avec un employé (ID Unique d'abord), modification d'un participant, limites de tickets, tirage définitif et section de l'accueil échappée. Base réelle, lignes « zz-test » retirées.
import nodeTest, { after } from 'node:test';
import assert from 'node:assert/strict';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { entreprise } from '../src/entreprise/index.js';
import {
  ajouterParticipant, annulerTirage, creerTombola, detailTombola, injecterTombolas, listerTombolas, modifierParticipant, modifierTombola, purgerTombolas, employeProche, ressemblance, retirerParticipant, supprimerTombola, ticketsGagnes, tirer, tirerTombola, tombolasVitrine,
} from '../src/entreprise/tombola.js';

declarerParametres(entreprise.parametres);   // comme au démarrage : les classements lisent l'objectif d'équipe
const test = moduleActif('tombola') ? nodeTest : nodeTest.skip;
after(async () => {
  await prisma.tombola.deleteMany({ where: { nom: { startsWith: 'zz-test' } } });
  await prisma.$disconnect();
});

const NORA = { idUnique: '900001', telephone: '555-0101' };

test('tickets : un par palier atteint, run et factures additionnés', () => {
  assert.equal(ticketsGagnes(4620, 0, 1500, null), 3);
  assert.equal(ticketsGagnes(1499, 0, 1500, null), 0);
  assert.equal(ticketsGagnes(3000, 25000, 1500, 10000), 4);
  assert.equal(ticketsGagnes(1600, -500, 1500, 1000), 1);   // un avoir ne retire pas les tickets gagnés par les ventes
});

test('tirage : les tickets pèsent, une personne gagne un lot au plus, pas de gagnant sans ticket restant', () => {
  const p = [{ nom: 'a', tickets: 3 }, { nom: 'b', tickets: 1 }, { nom: 'c', tickets: 0 }];
  assert.deepEqual(tirer(p, 3, () => 0).map(g => g?.nom ?? null), ['a', 'b', null]);
  assert.equal(tirer(p, 1, () => 2)[0]!.nom, 'a');   // rangs 0 à 2 : a ; rang 3 : b
  assert.equal(tirer(p, 1, () => 3)[0]!.nom, 'b');
});

test('ressemblance : casse, accents et ordre prénom/nom ignorés', () => {
  const fiches = [{ prenom: 'Élodie', nom: 'Martin' }];
  assert.equal(ressemblance('  elodie   MARTIN ', fiches), 'Élodie Martin');
  assert.equal(ressemblance('martin élodie', fiches), 'Élodie Martin');
  assert.equal(ressemblance('Elodie Martinez', fiches), null);
});

test('employé : une fiche à vrai ID Unique se compare par lui seul, une fiche à ID provisoire par le nom', () => {
  const fiches = [{ prenom: 'Marc', nom: 'Olsen', idUnique: '112', idProvisoire: false }, { prenom: 'Léa', nom: 'Roux', idUnique: 'PROV-B12', idProvisoire: true }];
  assert.deepEqual(employeProche('Quelqu’un', '112', fiches), { nom: 'Marc Olsen', par: 'id' });
  assert.deepEqual(employeProche('Quelqu’un', '0112', fiches), { nom: 'Marc Olsen', par: 'id' });   // zéros de tête ignorés
  assert.equal(employeProche('marc OLSEN', '113', fiches), null);   // homonyme, autre ID : une autre personne
  assert.deepEqual(employeProche('roux léa', '114', fiches), { nom: 'Léa Roux', par: 'nom' });
  assert.equal(employeProche('Léa Rousse', '114', fiches), null);
});

const demain = () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
const AUTEUR = { compteId: 1, nom: 'zz-test' };

test('tout public : limites, même personne sur une ligne, tirage définitif, accueil échappé', async () => {
  const id = await creerTombola({ nom: 'zz-test <b>', publique: true, lots: ['<i>lot</i>'], dateTirage: demain(), prix: 50, nbTickets: 10, maxParPersonne: 6 });
  await ajouterParticipant(id, { nom: 'Nora Vidal', ...NORA, tickets: 4 }, AUTEUR);
  await ajouterParticipant(id, { nom: 'nora VIDAL', ...NORA, tickets: 2 }, AUTEUR);
  await assert.rejects(ajouterParticipant(id, { nom: 'Nora Vidal', ...NORA, tickets: 1 }, AUTEUR), /6 tickets par personne/);
  await assert.rejects(ajouterParticipant(id, { nom: 'Autre', ...NORA, tickets: 1 }, AUTEUR), /déjà enregistré/);
  await assert.rejects(ajouterParticipant(id, { nom: 'Sans ID', tickets: 1 }, AUTEUR), /ID Unique/);
  await assert.rejects(ajouterParticipant(id, { nom: 'Autre', idUnique: '900002', telephone: '555-0102', tickets: 5 }, AUTEUR), /reste que 4/);
  // second envoi d'une même saisie : la page annonce encore 0 ticket pour cette personne
  const double = { nom: 'Double Clic', idUnique: '900006', telephone: '555-0106', tickets: 1, deja: 0 };
  await ajouterParticipant(id, double, AUTEUR);
  await assert.rejects(ajouterParticipant(id, double, AUTEUR), /déjà passée/);
  await retirerParticipant(id, (await detailTombola(id)).saisis.find(p => p.idUnique === '900006')!.id);
  const d = await detailTombola(id);
  assert.deepEqual([d.participants, d.tickets, d.saisis.length], [1, 6, 1]);

  const html = '<section id="tombolas" data-si-tombolas hidden data-vente="Au siège"><div id="tombolas-liste"></div></section>';
  const rendu = injecterTombolas(html, (await tombolasVitrine()).filter(t => t.id === id));
  assert.ok(rendu.includes('zz-test &lt;b&gt;') && rendu.includes('&lt;i&gt;lot&lt;/i&gt;') && rendu.includes('Au siège') && !rendu.includes(' hidden data-vente'));
  assert.equal((rendu.match(/class="p"/g) ?? []).length, 12);   // 6 vendus sur 10 : 12 trous sur 20
  // page du modèle : billet, mêmes chiffres, mêmes échappements
  const billet = injecterTombolas(html.replace('<div id=', '<div class="tombolas" id='), (await tombolasVitrine()).filter(t => t.id === id));
  assert.ok(billet.includes('class="billet"') && billet.includes('zz-test &lt;b&gt;') && billet.includes('&lt;i&gt;lot&lt;/i&gt;') && billet.includes('Au siège') && !billet.includes(' hidden data-vente'));
  assert.equal((billet.match(/class="p"/g) ?? []).length, 12);
  // hors du grand billet : tickets restants, « Complet » quand tout est vendu, rien sans plafond
  const v = (await tombolasVitrine()).find(t => t.id === id)!;
  const liste = (autre: typeof v) => injecterTombolas('<div class="tombolas" id="tombolas-liste"></div>', [v, autre]).split('tombolas__autres')[1]!;
  assert.match(liste({ ...v }), /· 4 tickets restants sur 10<\/p><b>50\u00a0\$ le ticket/);
  assert.match(liste({ ...v, tickets: 9 }), /· 1 ticket restant sur 10</);
  assert.match(liste({ ...v, tickets: 10 }), /<b>Complet<\/b>/);
  assert.doesNotMatch(liste({ ...v, tickets: 10 }), /restant|le ticket/);
  assert.doesNotMatch(liste({ ...v, nbTickets: null }), /restant|Complet/);
  // grand billet : plus de prix ni de phrase de vente une fois complet ; le premier du mois s'écrit « 1er »
  const grand = (t: typeof v, place = '<div class="tombolas" id="tombolas-liste"></div>') => injecterTombolas(`<section id="tombolas" data-vente="En vente ici">${place}`, [t]).split('data-vente="En vente ici"')[1]!;
  for (const place of [undefined, '<div id="tombolas-liste"></div>']) {
    assert.match(grand({ ...v, tickets: 9 }, place), /En vente ici[\s\S]*le ticket/);
    assert.match(grand({ ...v, tickets: 10 }, place), />Complet</);
    assert.doesNotMatch(grand({ ...v, tickets: 10 }, place), /le ticket|En vente ici/);
    assert.match(grand({ ...v, dateTirage: '2027-02-01' }, place), /Tirage le lundi 1er février/);
    assert.match(grand({ ...v, dateTirage: '2027-02-11' }, place), /jeudi 11 février/);
  }

  await tirerTombola(id);
  await assert.rejects(tirerTombola(id), /déjà tirée/);
  await assert.rejects(ajouterParticipant(id, { nom: 'Trop tard', idUnique: '900003', telephone: '555-0103', tickets: 1 }, AUTEUR), /déjà tirée/);
  assert.deepEqual((await detailTombola(id)).gagnants, ['Nora Vidal']);
});

test('modifier un participant : identité et total de tickets, dans les limites, ligne périmée refusée', async () => {
  const id = await creerTombola({ nom: 'zz-test modif', publique: true, lots: ['x'], dateTirage: demain(), prix: 50, nbTickets: 10, maxParPersonne: 6 });
  await ajouterParticipant(id, { nom: 'zz-test Ana', idUnique: '900020', telephone: '555-0120', tickets: 3, confirmer: true }, AUTEUR);
  await ajouterParticipant(id, { nom: 'zz-test Bob', idUnique: '900021', telephone: '555-0121', tickets: 2, confirmer: true }, AUTEUR);
  const ligne = async (idUnique: string) => (await detailTombola(id)).saisis.find(p => p.idUnique === idUnique)!;
  const modifier = async (idUnique: string, champs: Record<string, unknown>) => {
    const p = await ligne(idUnique);
    const avant = { nom: p.nom, idUnique: p.idUnique, telephone: p.telephone, tickets: p.tickets };
    return modifierParticipant(id, p.id, { ...avant, ...champs, avant, confirmer: true });
  };
  await modifier('900020', { nom: 'zz-test Anna', idUnique: '900022', telephone: '555-0199', tickets: 5 });
  const a = await ligne('900022');
  assert.deepEqual([a.nom, a.telephone, a.tickets, a.saisiPar], ['zz-test Anna', '555-0199', 5, 'zz-test']);
  await modifier('900022', { tickets: 1 });   // un total plus bas
  assert.equal((await ligne('900022')).tickets, 1);
  await assert.rejects(modifier('900022', { tickets: 0 }), /Nombre de tickets/);
  await assert.rejects(modifier('900022', { tickets: 7 }), /6 tickets par personne/);
  await assert.rejects(modifier('900022', { idUnique: '900021' }), /déjà celui de zz-test Bob/);
  await modifier('900022', { tickets: 6 });
  await assert.rejects(modifier('900021', { tickets: 5 }), /reste que 4/);   // 10 - 6 pour les autres
  // la page affichait une ligne qui a changé depuis (autre saisie, double envoi) : refusé
  const b = await ligne('900021');
  const avant = { nom: b.nom, idUnique: b.idUnique, telephone: b.telephone, tickets: b.tickets - 1 };
  await assert.rejects(modifierParticipant(id, b.id, { ...avant, tickets: 3, avant, confirmer: true }), /vient d’être modifiée/);
  assert.deepEqual([(await detailTombola(id)).tickets], [8]);
  await tirerTombola(id);
  await assert.rejects(modifier('900021', { tickets: 1 }), /déjà tirée/);
});

test('saisie refusée : date passée, sans lot, sans ticket au tirage', async () => {
  const base = { nom: 'zz-test refus', publique: true, lots: ['x'], dateTirage: demain(), prix: 1, nbTickets: 5 };
  await assert.rejects(creerTombola({ ...base, dateTirage: '2020-01-01' }), /passée/);
  await assert.rejects(creerTombola({ ...base, lots: ['  '] }), /lots/);
  await assert.rejects(creerTombola({ ...base, nbTickets: 0 }), /Nombre de tickets/);
  // saisie d'avant l'ID Unique : retrouvée par le nom, pas de seconde ligne
  const ancien = await creerTombola({ ...base, nbTickets: '' });
  await prisma.participantTombola.create({ data: { tombolaId: ancien, cle: 'ancien joueur', nom: 'Ancien Joueur', tickets: 2 } });
  await ajouterParticipant(ancien, { nom: 'ancien JOUEUR', idUnique: '900005', telephone: '555-0105', tickets: 1 }, AUTEUR);
  assert.deepEqual((await detailTombola(ancien)).saisis.map(p => [p.idUnique, p.tickets]), [['900005', 3]]);
  // vide : pas de limite
  const libre = await creerTombola({ ...base, nbTickets: '' });
  await ajouterParticipant(libre, { nom: 'Gros Acheteur', idUnique: '900004', telephone: '555-0104', tickets: 5000 }, AUTEUR);
  await assert.rejects(tirerTombola(await creerTombola(base)), /Aucun ticket/);
});

test('modifier garde ce qui est vendu ; retirer et supprimer effacent ; tirée, seuls le nom et les lots se renomment', async () => {
  const base = { nom: 'zz-test modif', publique: true, lots: ['Lot'], dateTirage: '2999-01-01', prix: 100, nbTickets: 10, maxParPersonne: 5 };
  const id = await creerTombola(base);
  await ajouterParticipant(id, { nom: 'zz-test Zoé', tickets: 3, ...NORA, confirmer: true }, { compteId: 0, nom: 'Testeur' });
  await modifierTombola(id, { ...base, prix: 150 });   // après des ventes : la page le confirme, le montant de chacun suit
  assert.equal((await detailTombola(id)).prix, 150);
  await assert.rejects(modifierTombola(id, { ...base, nbTickets: 2, maxParPersonne: 2 }), /au moins ce nombre/);
  await assert.rejects(modifierTombola(id, { ...base, maxParPersonne: 2 }), /au moins ce nombre/);
  await modifierTombola(id, { ...base, nom: 'zz-test renommée', publique: false, lots: ['A', 'B'] });
  const v = await detailTombola(id);
  assert.equal(v.nom, 'zz-test renommée');
  assert.equal(v.publique, true, '« pour qui » ne change pas');
  assert.deepEqual(v.lots, ['A', 'B']);
  await assert.rejects(retirerParticipant(id, 0), /introuvable/);
  await retirerParticipant(id, v.saisis[0]!.id);
  assert.equal((await detailTombola(id)).tickets, 0);
  await ajouterParticipant(id, { nom: 'zz-test Zoé', tickets: 1, ...NORA, confirmer: true }, { compteId: 0, nom: 'Testeur' });
  await tirerTombola(id);
  // tirée : nom et libellés, autant de lots ; le reste est ignoré
  await assert.rejects(modifierTombola(id, { ...base, lots: ['A'] }), /garde ses 2 lots/);
  await modifierTombola(id, { ...base, nom: 'zz-test tirée', lots: ['A+', 'B+'], prix: 999, dateTirage: '2020-01-01' });
  const tiree = await detailTombola(id);
  assert.deepEqual([tiree.nom, tiree.lots, tiree.prix, tiree.dateTirage, tiree.gagnants![0]], ['zz-test tirée', ['A+', 'B+'], 100, '2999-01-01', 'zz-test Zoé']);
  await assert.rejects(retirerParticipant(id, tiree.saisis[0]!.id), /déjà tirée/);
  await supprimerTombola(id);
  await assert.rejects(detailTombola(id), /introuvable/);
});

test('annuler un tirage : motif exigé, tombola de nouveau en cours, ancien tirage gardé hors du public', async () => {
  const id = await creerTombola({ nom: 'zz-test annulée', publique: true, lots: ['Lot'], dateTirage: demain(), prix: 10 });
  await assert.rejects(annulerTirage(id, { motif: 'Erreur de saisie' }, 'Testeur'), /pas tirée/);
  await ajouterParticipant(id, { nom: 'zz-test Léa', idUnique: '900010', telephone: '555-0110', tickets: 2, confirmer: true }, AUTEUR);
  await tirerTombola(id);
  const avant = await detailTombola(id);
  await assert.rejects(annulerTirage(id, { motif: ' ' }, 'Testeur'), /pourquoi/);
  await assert.rejects(annulerTirage(id, { motif: 'Erreur de saisie', instantTirage: '2020-01-01T00:00:00.000Z' }, 'Testeur'), /a changé/);
  await annulerTirage(id, { motif: 'Erreur de saisie', instantTirage: avant.instantTirage }, 'Testeur');
  await assert.rejects(annulerTirage(id, { motif: 'Erreur de saisie', instantTirage: avant.instantTirage }, 'Testeur'), /pas tirée/);   // second clic
  const d = await detailTombola(id);
  assert.deepEqual([d.tireeLe, d.gagnants, d.saisis.length], [null, null, 1]);
  assert.deepEqual(d.tiragesAnnules.map(a => [a.par, a.motif, a.gagnants, a.tickets]), [['Testeur', 'Erreur de saisie', ['zz-test Léa'], 2]]);
  // rien de l'annulation dans ce que lisent l'accueil et la page Quota
  const publique = (await tombolasVitrine()).find(t => t.id === id)!;
  assert.ok(publique && !('tiragesAnnules' in publique) && !publique.tireeLe);
  await modifierTombola(id, { nom: 'zz-test annulée', lots: ['Lot', 'Autre'], dateTirage: demain(), prix: 20 });   // tout redevient modifiable
  await tirerTombola(id);
  assert.equal((await detailTombola(id)).tiragesAnnules.length, 1);
});

test('jamais tirée : quittée par l’accueil après quelques jours, effacée un an après la date prévue', async () => {
  const ilYA = (jours: number) => new Date(Date.now() - jours * 86_400_000);
  const creer = (jours: number) => prisma.tombola.create({ data: { nom: `zz-test oubliée ${jours}`, publique: true, lots: ['x'], dateTirage: ilYA(jours), prix: 1 } });
  const [recente, passee, vieille] = [await creer(2), await creer(30), await creer(400)];
  const vues = (await tombolasVitrine()).map(t => t.id);
  assert.deepEqual([vues.includes(recente.id), vues.includes(passee.id)], [true, false]);
  await purgerTombolas();
  const restantes = await prisma.tombola.findMany({ where: { id: { in: [passee.id, vieille.id] } } });
  assert.deepEqual(restantes.map(t => t.id), [passee.id]);
});

test('employés : la liste sans chiffres par personne, le détail sans ventes sans rh-voir ; réglages changés pendant le tirage refusés',
  { skip: !moduleActif('tombola') || !moduleActif('quota') }, async () => {
    const id = (await prisma.tombola.create({ data: { nom: 'zz-test employés', publique: false, lots: ['x'], dateTirage: new Date('2020-01-13'), semaine: new Date('2020-01-06'), palierRun: 100 } })).id;
    assert.ok((await listerTombolas()).every(t => !('employes' in t)));
    assert.ok((await detailTombola(id)).employes.every(e => !('unites' in e)));
    assert.ok((await detailTombola(id, true)).employes.every(e => 'unites' in e));
    // le tirage attend le verrou, les tickets déjà comptés ; le palier change avant qu'il le prenne
    let tirage!: Promise<unknown>;
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tombola:' + id}))`;
      tirage = assert.rejects(tirerTombola(id), /vient d’être modifiée/);
      await new Promise(r => setTimeout(r, 1000));
      await tx.tombola.update({ where: { id }, data: { palierRun: 200 } });
    }, { timeout: 10_000 });
    await tirage;
  });
