// ENTREPRISE — factures : paiement constaté en jeu (recevoirFactureMonitoring) et totaux (facturesComptees), vérifiés
// sur la base réelle. Calculs d'argent : chaque cas ci-dessous a déjà produit un mauvais total ou un doublon.
// Dates fixées en 2024 : une semaine récente peut être verrouillée par la DOT (paiement alors ignoré), jamais une si ancienne.
// Lignes de test préfixées « zz-test », retirées à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { facturesComptees, recevoirFactureMonitoring } from '../src/entreprise/facture.js';
import { recevoirRun } from '../src/entreprise/run.js';

const DISCORD = '990000000000000301';
let employeId = 0;

before(async () => {
  employeId = (await prisma.employe.create({ data: { idUnique: 'zz-test-fact', idUniqueNormalise: 'zz-test-fact', prenom: 'Test', nom: 'Facture', gradeCle: 'zz-test', discordId: DISCORD, discordPseudo: 'zz-test-pseudo', discordPseudoNormalise: 'zz-test-pseudo' } })).id;
});
after(async () => {
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test' } } });
  await prisma.run.deleteMany({ where: { vendeurNom: { startsWith: 'zz-test' } } });
  await prisma.employe.deleteMany({ where: { idUnique: 'zz-test-fact' } });
  await prisma.$disconnect();
});

const evenement = (payload: unknown, sentAt = new Date().toISOString()) => ({ guildId: '1', eventType: 'monitoring.invoice', sentAt, payload });
const paiement = (extra: Record<string, unknown> = {}, parsed: Record<string, unknown> = {}) =>
  ({ jobId: 'zz-job', description: 'zz-test', logTimestamp: '2024-03-04T09:59:00.000Z', playerDiscord: DISCORD, playerName: 'zz-test-pseudo', parsed: { payerName: 'zz-test client', amount: 1200, taxPercent: 10, ...parsed }, ...extra });
const lignes = () => prisma.facture.findMany({ where: { clientNom: { startsWith: 'zz-test' }, source: 'monitoring' } });

test('un même événement renvoyé après un échec ne crée qu’une facture', async () => {
  const e = evenement(paiement(), '2024-03-04T10:00:00.000Z');
  await recevoirFactureMonitoring(e);
  await recevoirFactureMonitoring(e);   // nouvelle tentative du bot : même corps, même sentAt
  assert.equal((await lignes()).length, 1);
});

test('le paiement est rattaché par ID Discord, jamais par pseudo (homonyme)', async () => {
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test' } } });
  await recevoirFactureMonitoring(evenement(paiement({ playerDiscord: '', playerName: 'zz-test-pseudo' }, { payerName: 'zz-test sans id' })));
  await recevoirFactureMonitoring(evenement(paiement({}, { payerName: 'zz-test avec id' })));
  const [sans, avec] = [await prisma.facture.findFirstOrThrow({ where: { clientNom: 'zz-test sans id' } }), await prisma.facture.findFirstOrThrow({ where: { clientNom: 'zz-test avec id' } })];
  assert.equal(sans.employeId, null, 'un pseudo seul ne crédite personne');
  assert.equal(avec.employeId, employeId);
});

test('un montant hors bornes ou nul est ignoré sans erreur (le bot ne réessaie pas)', async () => {
  const avant = (await lignes()).length;
  for (const amount of [0, -5, 3_000_000_000, 'abc']) await recevoirFactureMonitoring(evenement(paiement({}, { payerName: 'zz-test invalide', amount })));
  assert.equal((await lignes()).length, avant);
});

test('facturesComptees : annulée sans avoir exclue, annulée avec avoir comptée (l’avoir la compense)', async () => {
  const base = { source: 'manuel', clientNom: 'zz-test totaux', dateFacture: new Date() };
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-annulee', sousTotal: 7000, total: 7000, statutPaiement: 'ANNULEE', employeId } });
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-normale', sousTotal: 400, total: 400, statutPaiement: 'EN_ATTENTE', employeId } });
  const remboursee = await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-remboursee', sousTotal: 1500, total: 1500, statutPaiement: 'ANNULEE', employeId } });
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-avoir', sousTotal: -1500, total: -1500, statutPaiement: 'PAYEE', avoirDeId: remboursee.id, employeId } });
  const somme = await prisma.facture.aggregate({ where: { clientNom: 'zz-test totaux', ...(await facturesComptees()) }, _sum: { total: true } });
  assert.equal(somme._sum.total, 400, '7000 exclue ; 1500 − 1500 = 0 ; reste la facture normale');
});

test('facturesComptees : une commande du bot annulée (CANCELLED) ne compte pas', async () => {
  const base = { source: 'order', clientNom: 'zz-test commande', dateFacture: new Date(), total: 900, sousTotal: 900, statutPaiement: 'PAID' };
  await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-annulee', details: { status: 'CANCELLED' } } });
  await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-livree', total: 100, details: { status: 'DELIVERED' } } });
  const somme = await prisma.facture.aggregate({ where: { clientNom: 'zz-test commande', ...(await facturesComptees()) }, _sum: { total: true } });
  assert.equal(somme._sum.total, 100);
});

test('une vente en jeu (run) : l’ID Discord quand il est là, jamais le pseudo', async () => {
  const vente = (discord: string) => ({ guildId: '1', eventType: 'monitoring.sale', sentAt: new Date().toISOString(),
    payload: { jobId: 'zz-job', description: 'zz-test', logTimestamp: discord ? '2024-03-04T10:01:00.000Z' : '2024-03-04T10:00:00.000Z', playerDiscord: discord, playerName: 'zz-test-pseudo', parsed: { itemLabel: 'zz', quantity: 2, totalPrice: 100, companyShare: 50 } } });
  await recevoirRun(vente(''));        // pseudo seul : ne crédite personne
  await recevoirRun(vente(DISCORD));
  const runs = await prisma.run.findMany({ where: { vendeurNom: 'zz-test-pseudo' }, orderBy: { id: 'asc' } });
  assert.deepEqual(runs.map(r => r.employeId), [null, employeId]);
});

test('une vente sans ID Discord est rattachée au nom du personnage, sauf homonyme ; un renvoi plus tard ne double rien', async () => {
  const creer = (suffixe: string) => prisma.employe.create({ data: { idUnique: 'zz-nom-' + suffixe, idUniqueNormalise: 'zz-nom-' + suffixe, prenom: 'Zz-Lèon', nom: 'Test-Vendeur', gradeCle: 'employe' } });
  const log = new Date(Date.now() - 60_000).toISOString();
  const vente = (description: string, sentAt: string) => ({ guildId: '1', eventType: 'monitoring.sale', sentAt,
    payload: { jobId: 'zz-job-nom', description, logTimestamp: log, parsed: { itemLabel: 'zz', quantity: 2, totalPrice: 100, companyShare: 50, sellerName: 'zz leon test vendeur' } } });
  try {
    const fiche = await creer('a');
    await recevoirRun(vente('zz-1', log));
    await recevoirRun(vente('zz-1', new Date().toISOString()));   // même log renvoyé à une autre heure
    await creer('b');
    await recevoirRun(vente('zz-2', log));
    const runs = await prisma.run.findMany({ where: { jobId: 'zz-job-nom' }, orderBy: { id: 'asc' } });
    assert.deepEqual(runs.map(r => r.employeId), [fiche.id, null]);
    assert.equal(runs[0]!.vendeurNom, 'zz leon test vendeur');
  } finally {
    await prisma.run.deleteMany({ where: { jobId: 'zz-job-nom' } });
    await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-nom-' } } });
  }
});

test('un paiement sans logTimestamp est ignoré (seul le log identifie le paiement, jamais sentAt qui change à chaque rejeu)', async () => {
  const avant = (await lignes()).length;
  const sans = paiement({}, { payerName: 'zz-test sans horodatage' });
  delete (sans as Record<string, unknown>).logTimestamp;
  await recevoirFactureMonitoring(evenement(sans, '2024-03-05T10:00:00.000Z'));
  await recevoirFactureMonitoring(evenement(sans, '2024-03-05T12:00:00.000Z'));   // rejeu avec un autre sentAt
  assert.equal((await lignes()).length, avant);
  // avec logTimestamp, deux rejeux à des sentAt différents ne font qu'une facture
  const avec = paiement({ logTimestamp: '2024-03-05T09:00:00.000Z' }, { payerName: 'zz-test rejeu' });
  await recevoirFactureMonitoring(evenement(avec, '2024-03-05T10:00:00.000Z'));
  await recevoirFactureMonitoring(evenement(avec, '2024-03-05T12:00:00.000Z'));
  assert.equal((await lignes()).filter(l => l.clientNom === 'zz-test rejeu').length, 1);
});

test('facturesComptees : l’avoir d’une commande annulée par le bot ne compte pas non plus (sinon le montant serait déduit deux fois)', async () => {
  const base = { source: 'order', clientNom: 'zz-test cmd-avoir', dateFacture: new Date(), statutPaiement: 'PAID' };
  const originale = await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-avoir', total: 800, sousTotal: 800, details: { status: 'CANCELLED' } } });
  await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-avoir-a', total: -800, sousTotal: -800, avoirDeId: originale.id, statutPaiement: 'PAYEE' } });
  await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-avoir-b', total: 50, sousTotal: 50, details: { status: 'DELIVERED' } } });
  const somme = await prisma.facture.aggregate({ where: { clientNom: 'zz-test cmd-avoir', ...(await facturesComptees()) }, _sum: { total: true } });
  assert.equal(somme._sum.total, 50);
});

test('facturesComptees(debut, fin) : borné à la période, même résultat que sans borne pour les factures de la période', async () => {
  const dans = new Date(), hier = new Date(Date.now() - 86_400_000), debut = new Date(Date.now() - 3_600_000), fin = new Date(Date.now() + 3_600_000);
  const base = { source: 'manuel', clientNom: 'zz-test periode' };
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-p-annulee', dateFacture: dans, total: 300, sousTotal: 300, statutPaiement: 'ANNULEE' } });
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-p-ok', dateFacture: dans, total: 20, sousTotal: 20, statutPaiement: 'PAYEE' } });
  await prisma.facture.create({ data: { ...base, numeroFacture: 'zz-p-hier', dateFacture: hier, total: 4000, sousTotal: 4000, statutPaiement: 'ANNULEE' } });
  const somme = async (c: object) => (await prisma.facture.aggregate({ where: { clientNom: 'zz-test periode', dateFacture: { gte: debut, lt: fin }, ...c }, _sum: { total: true } }))._sum.total;
  assert.equal(await somme(await facturesComptees(debut, fin)), 20);
  assert.equal(await somme(await facturesComptees()), 20);
});

test('le taux de taxe d’un paiement en jeu garde ses décimales', async () => {
  await recevoirFactureMonitoring(evenement(paiement({ logTimestamp: '2024-03-05T09:59:00.000Z' }, { payerName: 'zz-test taxe', taxPercent: 7.5 })));
  const f = await prisma.facture.findFirst({ where: { clientNom: 'zz-test taxe' } });
  assert.equal((f?.details as { taxPercent?: number }).taxPercent, 7.5);
});
