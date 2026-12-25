// ENTREPRISE — échéanciers (echeanciers.ts) : la reprise des contrats d'avant ne change aucune facture, relie chaque
// période déjà facturée à sa facture, libère celles qui sont annulées ou annulées par un avoir, et se rejoue sans effet.
// Une erreur ici facture deux fois une période, ou en oublie une. Base réelle, lignes « zz-test » retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { creerContrat, modifierContrat } from '../src/entreprise/contrats.js';
import { periode } from '../src/entreprise/contrats-periodes.js';
import {
  creerEcheancierPaiement, echeanciersDeContrats, facturerEcheances, marquerEcheancePayee, planPaiementDeFacture, modifierEcheance, supprimerEcheancier,
  facturerEtEnvoyerAutomatique, listerEcheanciers, prolongerEcheanciers, repartir, reprendreContratsExistants, synchroniserEcheancierContrat,
} from '../src/entreprise/echeanciers.js';
import { jourParis, versDate, versJour } from '../src/entreprise/texte.js';
import { appelBot, botDiscordConfigure, ErreurDiscord } from '../src/socle/discord.js';
import { apresLimite, infoLienSignature } from '../src/entreprise/facture.js';

const contrats: number[] = [];
const ajouter = (jours: number) => versJour(new Date(versDate(jourParis()).getTime() + jours * 864e5));
// contrat hebdomadaire commencé il y a 8 semaines : 9 périodes commencées (0 à 8)
const DEBUT = ajouter(-56);
const nouveauContrat = async (extra: object = {}) => {
  const c = await prisma.contrat.create({ data: { partenaire: 'zz-test client', partie: 'client', montant: 1000, periodicite: 'hebdomadaire', dateDebut: versDate(DEBUT), ...extra } });
  contrats.push(c.id); return c;
};
const facture = (contratId: number, i: number, j: number | null, extra: object = {}) => prisma.facture.create({
  data: {
    source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', sousTotal: 0, total: 3001, statutPaiement: 'EN_ATTENTE', contratId,
    periodeDebut: versDate(periode(DEBUT, 'hebdomadaire', i).debut), periodeFin: versDate(periode(DEBUT, 'hebdomadaire', j ?? i).fin), ...extra,
  },
});
const lignes = async (contratId: number) => prisma.echeance.findMany({ where: { echeancier: { contratId } }, orderBy: { periodeDebut: 'asc' } });

after(async () => {
  await prisma.echeancier.deleteMany({ where: { OR: [{ contratId: { in: contrats } }, { partenaire: { startsWith: 'zz-test' } }] } });
  await prisma.facture.deleteMany({ where: { OR: [{ numeroFacture: { startsWith: 'zz-test' } }, { contratId: { in: contrats } }] } });
  await prisma.contrat.deleteMany({ where: { id: { in: contrats } } });
  await prisma.$disconnect();
});

test('repartir : la somme des parts est toujours le total, la dernière absorbe le reste', () => {
  assert.deepEqual(repartir(3001, 3), [1000, 1000, 1001]);
  assert.deepEqual(repartir(100, 1), [100]);
  assert.equal(repartir(7, 4).reduce((s, x) => s + x, 0), 7);
  assert.deepEqual(repartir(10, 0), []);
});

test('reprise : périodes facturées reliées, annulées et avoirs libérés, hors calendrier ignorée, mêmes factures avant et après', async () => {
  const c = await nouveauContrat();
  const A = await facture(c.id, 0, 2);                       // 3 périodes, 3001
  const B = await facture(c.id, 3, null, { total: 1000, statutPaiement: 'PAYEE' });
  await facture(c.id, 4, null, { total: 1000, statutPaiement: 'ANNULEE' });
  const D = await facture(c.id, 5, null, { total: 1000 });
  await prisma.facture.create({ data: { source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', total: -1000, statutPaiement: 'PAYEE', avoirDeId: D.id } });
  const E = await facture(c.id, 6, null, { total: 1000, periodeDebut: versDate(ajouter(-56 + 6 * 7 + 1)) });   // début décalé d'un jour : hors calendrier

  const avant = await prisma.facture.findMany({ where: { numeroFacture: 'zz-test' }, orderBy: { id: 'asc' } });
  const bilan = await reprendreContratsExistants();
  assert.ok(bilan.ignorees >= 1, 'la facture hors calendrier est signalée');
  const l = await lignes(c.id);
  const parPeriode = (i: number) => l.find(x => versJour(x.periodeDebut) === periode(DEBUT, 'hebdomadaire', i).debut)!;
  assert.deepEqual([0, 1, 2].map(i => parPeriode(i).factureId), [A.id, A.id, A.id]);
  assert.deepEqual([0, 1, 2].map(i => parPeriode(i).montant), [1000, 1000, 1001], 'le total de la facture est réparti sans reste');
  assert.equal(parPeriode(3).factureId, B.id);
  for (const i of [4, 5, 6]) assert.equal(parPeriode(i).factureId, null, `période ${i} : annulée, avoir ou hors calendrier → reste à facturer`);
  assert.ok(l.length >= 9 + 12, 'toutes les périodes commencées, plus 12 d’avance');
  assert.ok(E.id);

  // aucune facture modifiée, créée ni supprimée par la reprise (l'avoir est une facture : comptée avec les autres)
  assert.deepEqual(await prisma.facture.findMany({ where: { numeroFacture: 'zz-test' }, orderBy: { id: 'asc' } }), avant);

  // reste à facturer : tout ce que ni A ni B ne couvrent parmi les 9 périodes commencées
  const attendues = [4, 5, 6, 7, 8].map(i => periode(DEBUT, 'hebdomadaire', i).debut);
  const plan = (await echeanciersDeContrats([c.id])).get(c.id)!;
  assert.deepEqual(plan.echeances.filter(x => x.statut === 'a-facturer').map(x => x.periodeDebut), attendues);

  // rejouée : plus rien ne change
  const avantRejeu = await lignes(c.id);
  await reprendreContratsExistants();
  assert.deepEqual(await lignes(c.id), avantRejeu);
});

test('reprise : des milliers de périodes facturées tiennent dans la transaction du contrat, au démarrage suivant aussi', async t => {
  const debut = ajouter(-3599);
  const c = await nouveauContrat({ periodicite: 'journalier', dateDebut: versDate(debut) });
  const f = await prisma.facture.create({
    data: { source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', total: 3_600_000, statutPaiement: 'PAYEE', contratId: c.id, periodeDebut: versDate(debut), periodeFin: versDate(jourParis()) },
  });
  const erreurs = t.mock.method(console, 'error');   // un contrat en échec est seulement journalisé
  await reprendreContratsExistants();
  await reprendreContratsExistants();
  assert.equal(erreurs.mock.callCount(), 0);
  assert.equal(await prisma.echeance.count({ where: { factureId: f.id } }), 3600);
});

test('liste : réponse bornée aux échéances récentes et à venir, totaux sur toutes', async () => {
  const c = await nouveauContrat({ periodicite: 'journalier', dateDebut: versDate(ajouter(-199)) });
  await synchroniserEcheancierContrat(c);
  const { id } = await prisma.echeancier.findUniqueOrThrow({ where: { contratId: c.id } });
  const lire = async () => (await listerEcheanciers()).find(x => x.id === id)!;
  assert.equal((await lire()).echeances.length, 200 + 12, 'rien de ce qui reste à facturer n’est masqué');
  const f = await prisma.facture.create({ data: { source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', total: 200_000, statutPaiement: 'PAYEE', contratId: c.id } });
  await prisma.echeance.updateMany({ where: { echeancierId: id, datePrevue: { lte: versDate(jourParis()) } }, data: { factureId: f.id } });
  const l = await lire();
  assert.equal(l.echeances.length, 60 + 12, 'les 60 dernières facturées et les 12 à venir');
  assert.equal(l.echeances[0].datePrevue, ajouter(-59));
  assert.equal(l.nombreEcheances, 212);
  assert.equal(l.montantRegle, 200_000);
});

test('facturer : une facture par échéance due, jamais deux fois ; une facture annulée rouvre son échéance', async () => {
  const c = await nouveauContrat();
  await synchroniserEcheancierContrat(c);
  const echeancier = await prisma.echeancier.findUniqueOrThrow({ where: { contratId: c.id } });
  const crees = await facturerEcheances(echeancier.id, [], null);
  assert.equal(crees.length, 9, 'les 9 périodes commencées, pas les 12 à venir');
  await assert.rejects(facturerEcheances(echeancier.id, [], null), /Aucune échéance n’est due/);
  const dernier = await prisma.echeance.findFirstOrThrow({ where: { echeancierId: echeancier.id, factureId: crees[8] } });
  await assert.rejects(facturerEcheances(echeancier.id, [dernier.id], null), /déjà été facturée/);
  // annulée : l'échéance se rouvre et se refacture, à la main seulement
  await prisma.facture.update({ where: { id: crees[8] }, data: { statutPaiement: 'ANNULEE', numeroFacture: 'zz-test' } });
  const rouvert = (await echeanciersDeContrats([c.id])).get(c.id)!;
  assert.equal(rouvert.aFacturer?.nombre, 1);
  await assert.rejects(facturerEcheances(echeancier.id, [], null), /Aucune échéance n’est due/);
  const refaite = await facturerEcheances(echeancier.id, [], 1);
  assert.equal(refaite.length, 1);
  assert.equal((await prisma.echeance.findUniqueOrThrow({ where: { id: dernier.id } })).factureId, refaite[0]);
  await prisma.facture.updateMany({ where: { contratId: c.id }, data: { numeroFacture: 'zz-test' } });
});

test('modifier le contrat régénère les échéances non facturées et garde les facturées ; la prolongation ne touche pas un montant ajusté', async () => {
  const c = await nouveauContrat();
  await synchroniserEcheancierContrat(c);
  const echeancier = await prisma.echeancier.findUniqueOrThrow({ where: { contratId: c.id } });
  const [premiere] = await facturerEcheances(echeancier.id, [(await prisma.echeance.findFirstOrThrow({ where: { echeancierId: echeancier.id }, orderBy: { periodeDebut: 'asc' } })).id], null);
  await prisma.facture.update({ where: { id: premiere }, data: { numeroFacture: 'zz-test' } });
  await prisma.echeance.updateMany({ where: { echeancierId: echeancier.id, factureId: null }, data: { montant: 1234 } });   // ajusté à la main
  await prolongerEcheanciers();
  assert.equal(await prisma.echeance.count({ where: { echeancierId: echeancier.id, montant: 1234 } }) > 0, true, 'la prolongation quotidienne ne régénère rien');
  await assert.rejects(modifierContrat(c.id, { partenaire: 'zz-test client', partie: 'client', montant: 1500, periodicite: 'mensuel', dateDebut: DEBUT }), /ne changent plus/);
  await modifierContrat(c.id, { partenaire: 'zz-test client', partie: 'client', montant: 1500, periodicite: 'hebdomadaire', dateDebut: DEBUT });
  const l = await lignes(c.id);
  assert.equal(l.find(x => x.factureId === premiere)?.montant, 1000, 'la facturée garde son montant');
  assert.ok(l.filter(x => !x.factureId).every(x => x.montant === 1500), 'les autres repartent du nouveau montant');
});

test('date de début ancienne déjà en base : les échéances restent bornées à 10 ans', async () => {
  const c = await nouveauContrat({ periodicite: 'journalier', dateDebut: versDate('1026-01-01') });
  await synchroniserEcheancierContrat(c);
  const l = await lignes(c.id);
  assert.equal(l.length, 3660 + 13, '10 ans en arrière, aujourd’hui, 12 d’avance');
  assert.equal(versJour(l[0].datePrevue), ajouter(-3660));
});

test('facturer par paquets : toutes les échéances dues, jamais deux fois même en simultané', async () => {
  const c = await nouveauContrat({ periodicite: 'journalier', dateDebut: versDate(ajouter(-299)) });
  await synchroniserEcheancierContrat(c);
  const { id } = await prisma.echeancier.findUniqueOrThrow({ where: { contratId: c.id } });
  const essais = await Promise.allSettled([facturerEcheances(id, [], null), facturerEcheances(id, [], null)]);
  assert.deepEqual(essais.map(x => x.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(await prisma.facture.count({ where: { contratId: c.id } }), 300);
  assert.equal((await lignes(c.id)).filter(x => x.factureId !== null).length, 300);
});

test('date de fin à plus de 10 ans refusée ; un contrat fournisseur n’a pas d’échéancier', async () => {
  const b = { partenaire: 'zz-test client', partie: 'client', montant: 100, periodicite: 'journalier', dateDebut: DEBUT, dateFin: '2060-01-01' };
  await assert.rejects(creerContrat(b, 1), /10 ans/);
  const f = await creerContrat({ ...b, partie: 'fournisseur', dateFin: null }, 1);
  contrats.push(f.id);
  assert.equal(await prisma.echeancier.count({ where: { contratId: f.id } }), 0);
});

test('paiement en plusieurs fois : la facture se solde au dernier règlement, la suppression est bloquée', async () => {
  const f = await prisma.facture.create({ data: { source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', total: 1000, statutPaiement: 'EN_ATTENTE' } });
  const e = await creerEcheancierPaiement(f.id, { premiere: jourParis(), nombre: 3, rythme: 'mensuel' }, 1);
  await assert.rejects(creerEcheancierPaiement(f.id, { premiere: jourParis(), nombre: 3, rythme: 'mensuel' }, 1), /existe déjà/);
  const echeances = await prisma.echeance.findMany({ where: { echeancierId: e.id }, orderBy: { datePrevue: 'asc' } });
  assert.deepEqual(echeances.map(x => x.montant), [333, 333, 334]);
  assert.ok(await planPaiementDeFacture(f.id));
  await assert.rejects(modifierEcheance(echeances[0].id, { datePrevue: jourParis(), montant: 1 }), /total/);
  for (const x of echeances.slice(0, 2)) await marquerEcheancePayee(x.id, 'Espèces');
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).statutPaiement, 'EN_ATTENTE');
  const liste = (await listerEcheanciers()).find(x => x.id === e.id)!;   // la liste ne montre ni details (discordId, salon du bot) ni compteId
  assert.ok(liste.facture && !('details' in liste.facture) && !('compteId' in liste));
  await assert.rejects(supprimerEcheancier(e.id), /Annulez les règlements/);
  await marquerEcheancePayee(echeances[2].id, 'Espèces');
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).statutPaiement, 'PAYEE');
});

test('facturation automatique : l’annonce porte le total et un lien personnel qui ouvre la facture', { skip: !botDiscordConfigure() && 'bot Discord non configuré' }, async () => {
  const salon = '900000000000000203';   // salon du faux bot
  const c = await creerContrat({ partenaire: 'zz-test client', partie: 'client', montant: 1500, periodicite: 'mensuel', dateDebut: jourParis(), salonDiscordId: salon, facturationAutomatique: true }, 1);
  contrats.push(c.id);
  await facturerEtEnvoyerAutomatique();
  const f = await prisma.facture.findFirstOrThrow({ where: { contratId: c.id } });
  const [m] = await appelBot('GET', `/channels/${salon}/messages?limit=1`) as { content: string; attachments: { filename: string }[] }[];
  assert.match(m.attachments[0].filename, /^facture-.*\.png$/, 'avec l’image du document');
  assert.match(m.content.replace(/\s/g, ' '), /^Facture \*\*.+\*\* : 1 500 \$, à régler.*\. Merci de la relire .*valable 7 jours\) : http/);
  const jeton = /jeton=([0-9a-f]{48})$/.exec(m.content)![1];
  assert.equal((await infoLienSignature(jeton)).id, f.id);
});

// le repère « salon introuvable » vient du bot (simulé en dev : DISCORD_BOT_TOKEN=simulation) ; sans bot, l'envoi n'a pas lieu et la suite laisserait des lignes
test('facturation automatique : seulement un contrat client en cours qui l’a activée, avec un salon ; jamais deux fois', { skip: !botDiscordConfigure() && 'bot Discord non configuré' }, async () => {
  const base = { partenaire: 'zz-test client', partie: 'client', montant: 100, periodicite: 'hebdomadaire', dateDebut: DEBUT };
  await assert.rejects(creerContrat({ ...base, facturationAutomatique: true }, 1), /salon/);
  await assert.rejects(creerContrat({ ...base, partie: 'fournisseur', salonDiscordId: '123456789012345678', facturationAutomatique: true }, 1), /contrat client/);
  const auto = await creerContrat({ ...base, salonDiscordId: '999999999999999993', facturationAutomatique: true }, 1);
  const manuel = await creerContrat(base, 1);
  const fini = await creerContrat({ ...base, salonDiscordId: '999999999999999994', facturationAutomatique: true, dateFin: ajouter(-3) }, 1);
  contrats.push(auto.id, manuel.id, fini.id);
  const bilan = await facturerEtEnvoyerAutomatique();
  assert.ok(bilan.facturees >= 9, 'les 9 périodes commencées du contrat automatique');
  const facturesDe = (id: number) => prisma.facture.count({ where: { contratId: id } });
  assert.equal(await facturesDe(auto.id), 9);
  assert.equal(await facturesDe(manuel.id), 0, 'un contrat sans l’option n’est jamais facturé seul');
  assert.equal(await facturesDe(fini.id), 0, 'un contrat terminé non plus');
  assert.equal(bilan.envoyees, 0, 'le salon est inconnu du bot simulé : rien n’est parti, mais les factures existent');
  assert.ok((await prisma.contrat.findUniqueOrThrow({ where: { id: auto.id } })).salonIntrouvableLe, 'repère « salon introuvable » posé');
  await prisma.facture.updateMany({ where: { contratId: auto.id }, data: { numeroFacture: 'zz-test' } });
  const second = await facturerEtEnvoyerAutomatique();
  assert.equal(await facturesDe(auto.id), 9, 'rien n’est refacturé');
  assert.ok(second.facturees < 9);
  // la reprise des contrats n'active jamais l'option
  await reprendreContratsExistants();
  assert.equal((await prisma.contrat.findUniqueOrThrow({ where: { id: manuel.id } })).facturationAutomatique, false);
});

test('facturation automatique : une échéance déjà facturée (annulée, avoir, facture supprimée) ne se refait qu’à la main', async () => {
  const c = await creerContrat({ partenaire: 'zz-test client', partie: 'client', montant: 100, periodicite: 'hebdomadaire', dateDebut: DEBUT }, 1);
  contrats.push(c.id);
  const plan = (await echeanciersDeContrats([c.id])).get(c.id)!;
  const [a, b, d] = plan.echeances;
  const [fa, fb, fd] = await facturerEcheances(plan.id, [a.id, b.id, d.id], 1);
  await prisma.facture.updateMany({ where: { id: { in: [fa, fb, fd] } }, data: { numeroFacture: 'zz-test' } });
  await prisma.facture.update({ where: { id: fa }, data: { statutPaiement: 'ANNULEE' } });
  await prisma.facture.create({ data: { source: 'manuel', numeroFacture: 'zz-test', clientNom: 'zz-test client', total: -100, statutPaiement: 'PAYEE', avoirDeId: fb } });
  await prisma.facture.delete({ where: { id: fd } });
  // la marque survit à un changement du contrat (qui régénère le reste) et à la reprise du démarrage
  await modifierContrat(c.id, { partenaire: 'zz-test client', partie: 'client', montant: 200, periodicite: 'hebdomadaire', dateDebut: DEBUT });
  await reprendreContratsExistants();
  const marquees = (await lignes(c.id)).slice(0, 3);
  assert.deepEqual(marquees.map(x => x.dejaFacturee), [true, true, true]);
  assert.equal(marquees[2].montant, 200, 'facture supprimée : l’échéance suit le nouveau montant');
  // tâche (sans auteur) : les 6 autres périodes commencées seulement
  const auto = await facturerEcheances(plan.id, [], null);
  await prisma.facture.updateMany({ where: { id: { in: auto } }, data: { numeroFacture: 'zz-test' } });
  assert.equal(auto.length, 6);
  await assert.rejects(facturerEcheances(plan.id, [], null), /Aucune échéance/);
  // toujours « à facturer », et la main les prend
  const dues = (await echeanciersDeContrats([c.id])).get(c.id)!.echeances.filter(x => x.statut === 'a-facturer');
  assert.equal(dues.length, 3);
  const main = await facturerEcheances(plan.id, [], 1);
  await prisma.facture.updateMany({ where: { id: { in: main } }, data: { numeroFacture: 'zz-test' } });
  assert.equal(main.length, 3);
});

test('envoi automatique : deux nouveaux essais sur un 429 seulement, 30 s d’attente au plus', async () => {
  const limite = (s: number) => new ErreurDiscord(429, 'limite', null, s);
  const essayer = async (erreurs: Error[]) => {
    const attentes: number[] = [];
    let n = 0;
    const issue = await apresLimite(async () => { if (n < erreurs.length) throw erreurs[n++]; return 'posté'; }, async ms => { attentes.push(ms); }).catch(e => e as Error);
    return { issue, attentes };
  };
  assert.deepEqual(await essayer([limite(2), limite(3)]), { issue: 'posté', attentes: [3000, 4000] });
  assert.equal((await essayer([limite(1), limite(1), limite(1)])).attentes.length, 2);
  assert.deepEqual((await essayer([limite(31)])).attentes, []);
  assert.deepEqual((await essayer([new ErreurDiscord(500, 'panne')])).attentes, []);
});
