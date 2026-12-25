// ENTREPRISE — événements du bot : date de l'événement (pas de la réception), vente non comptée deux fois si le bot réessaie, valeurs
// invalides ignorées, ancienne livraison d'une commande sans effet sur un état plus récent. Base réelle, lignes « zz-test » retirées.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { instantEvenement, instantLogBot, texteBorne } from '../src/entreprise/texte.js';
import { recevoirRun } from '../src/entreprise/run.js';
import { recevoirFactureCommande, recevoirFactureMonitoring } from '../src/entreprise/facture.js';

const maintenant = () => new Date().toISOString();
const il_y_a = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const vente = (extra: Record<string, unknown> = {}, parsed: Record<string, unknown> = {}) => ({
  guildId: '', eventType: 'monitoring.sale', sentAt: il_y_a(60),
  payload: { jobId: 'zz-test', playerDiscord: '900000000000000911', playerName: 'zz-test', description: 'zz-test vente', logTimestamp: il_y_a(90), parsed: { itemLabel: 'zz', quantity: 2, totalPrice: 100, companyShare: 40, ...parsed }, ...extra },
});

after(async () => {
  await prisma.run.deleteMany({ where: { jobId: 'zz-test' } });
  await prisma.facture.deleteMany({ where: { idBot: { startsWith: 'zz-test' } } });
});

test('instantEvenement : l’horodatage du log, sinon l’envoi, sinon la réception ; jamais le futur ni une date très ancienne', () => {
  const log = il_y_a(90), envoi = il_y_a(60);
  assert.equal(instantEvenement({ logTimestamp: log }, envoi).toISOString(), log);
  assert.equal(instantEvenement({ logTimestamp: 'n’importe quoi' }, envoi).toISOString(), envoi);
  assert.equal(instantEvenement(null, envoi).toISOString(), envoi);
  const apres = Date.now();
  assert.ok(instantEvenement({ logTimestamp: '2001-01-01T00:00:00Z' }, '2001-01-01T00:00:00Z').getTime() >= apres - 1000);
  assert.ok(instantEvenement({}, new Date(Date.now() + 3_600_000).toISOString()).getTime() <= Date.now() + 1000);
});

test('vente : datée du log, enregistrée une seule fois si le bot renvoie le même événement', async () => {
  const e = vente();
  await recevoirRun(e); await recevoirRun(e);
  const lignes = await prisma.run.findMany({ where: { jobId: 'zz-test' } });
  assert.equal(lignes.length, 1);
  assert.equal(lignes[0].creeLe.toISOString(), (e.payload as { logTimestamp: string }).logTimestamp);
});

test('vente : quantité nulle ou valeur hors des bornes ignorée sans erreur (le bot ne réessaiera pas)', async () => {
  for (const parsed of [{ quantity: 0 }, { quantity: -3 }, { totalPrice: 3_000_000_000 }, { companyShare: -1 }]) {
    await recevoirRun(vente({ description: `zz-test ${JSON.stringify(parsed)}` }, parsed));
  }
  assert.equal(await prisma.run.count({ where: { jobId: 'zz-test', description: { contains: '{' } } }), 0);
});

test('commande : une ancienne livraison arrivée après une plus récente ne la remplace pas ; un article vide est ignoré', async () => {
  const commande = (sentAt: string, paymentStatus: string, items: unknown[] = []) => ({ guildId: '', eventType: 'order.updated', sentAt, payload: { orderId: 'zz-test-cmd', paymentStatus, total: 10, subtotal: 10, items } });
  await recevoirFactureCommande(commande(il_y_a(10), 'PAID', [null, { name: 'a', unitPrice: 5, quantity: 2 }]));
  await recevoirFactureCommande(commande(il_y_a(60), 'UNPAID'));   // nouvelle tentative d'un événement plus ancien
  const f = await prisma.facture.findUnique({ where: { idBot: 'zz-test-cmd' } });
  assert.equal(f?.statutPaiement, 'PAID');
  assert.equal((f?.details as { articles: unknown[] }).articles.length, 1);
});

test('instantLogBot : la date du log est gardée quel que soit son âge ; futur, antérieure à 2020 ou illisible : l’envoi', () => {
  const envoi = il_y_a(60), vieux = '2026-01-07T12:00:00.000Z';
  assert.equal(instantLogBot({ logTimestamp: vieux }, envoi).toISOString(), vieux);
  assert.equal(instantLogBot({ logTimestamp: new Date(Date.now() + 3_600_000).toISOString() }, envoi).toISOString(), envoi);
  assert.equal(instantLogBot({ logTimestamp: '2001-01-01T00:00:00Z' }, envoi).toISOString(), envoi);
  assert.equal(instantLogBot({ logTimestamp: '1' }, envoi).toISOString(), envoi);
  assert.equal(instantLogBot({}, envoi).toISOString(), envoi);
});

test('vente et facture du bot : une semaine verrouillée les ignore, une semaine ouverte les enregistre à leur vraie date', async () => {
  // 2021-03-08 : un lundi, loin de toute vraie semaine ; 2021-03-15 : la semaine suivante, restée ouverte
  const verrouillee = new Date('2021-03-08T00:00:00Z'), logVerrou = '2021-03-10T12:00:00.000Z', logOuvert = '2021-03-17T12:00:00.000Z';
  const facture = (logTimestamp: string, payerName: string) => ({ guildId: '', eventType: 'monitoring.invoice', sentAt: maintenant(),
    payload: { jobId: 'zz-test', playerDiscord: '', logTimestamp, description: 'zz-test facture', parsed: { amount: 500, taxPercent: 5, payerName } } });
  await prisma.declarationDot.create({ data: { semaine: verrouillee, statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  try {
    await recevoirRun(vente({ logTimestamp: logVerrou, description: 'zz-test verrou' }));
    await recevoirRun(vente({ logTimestamp: logOuvert, description: 'zz-test ouvert' }));
    await recevoirFactureMonitoring(facture(logVerrou, 'zz-test verrou'));
    await recevoirFactureMonitoring(facture(logOuvert, 'zz-test ouvert'));
    const runs = await prisma.run.findMany({ where: { jobId: 'zz-test', description: { in: ['zz-test verrou', 'zz-test ouvert'] } } });
    assert.deepEqual(runs.map(r => [r.description, r.creeLe.toISOString()]), [['zz-test ouvert', logOuvert]]);
    const factures = await prisma.facture.findMany({ where: { clientNom: { startsWith: 'zz-test ' } } });
    assert.deepEqual(factures.map(f => [f.clientNom, f.dateFacture.toISOString()]), [['zz-test ouvert', logOuvert]]);
  } finally {
    await prisma.declarationDot.deleteMany({ where: { semaine: verrouillee } });
    await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test ' } } });
  }
});

test('commande du bot : un renvoi qui vise une facture d’une semaine verrouillée est ignoré ; hors semaine figée, il s’applique', async () => {
  const figee = new Date('2021-03-08T00:00:00Z');   // un lundi, loin de toute vraie semaine
  const commande = (orderId: string, paymentStatus: string) => ({ guildId: '', eventType: 'order.updated', sentAt: il_y_a(5), payload: { orderId, paymentStatus, total: 10, subtotal: 10, items: [] } });
  await prisma.declarationDot.create({ data: { semaine: figee, statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  try {
    const base = { source: 'order', clientNom: 'zz-test fige', total: 10, sousTotal: 10, statutPaiement: 'UNPAID' };
    await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-fige', dateFacture: new Date('2021-03-10T12:00:00Z') } });
    await prisma.facture.create({ data: { ...base, idBot: 'zz-test-cmd-ouverte', dateFacture: new Date('2021-03-17T12:00:00Z') } });
    await recevoirFactureCommande(commande('zz-test-cmd-fige', 'PAID'));
    await recevoirFactureCommande(commande('zz-test-cmd-ouverte', 'PAID'));
    assert.equal((await prisma.facture.findUnique({ where: { idBot: 'zz-test-cmd-fige' } }))?.statutPaiement, 'UNPAID');
    assert.equal((await prisma.facture.findUnique({ where: { idBot: 'zz-test-cmd-ouverte' } }))?.statutPaiement, 'PAID');
  } finally {
    await prisma.declarationDot.deleteMany({ where: { semaine: figee } });
    await prisma.facture.deleteMany({ where: { clientNom: 'zz-test fige' } });
  }
});

test('clé d’une vente et d’un paiement : messageId + embedIndex distinguent deux logs identiques à la seconde, sans eux la clé d’avant', async () => {
  const { clesRun } = await import('../src/entreprise/run.js');
  const { clesFacture } = await import('../src/entreprise/facture.js');
  const log = new Date('2026-12-01T10:00:00Z');
  const p = (extra: Record<string, unknown> = {}) => ({ jobId: 'j', description: 'd', logTimestamp: log.toISOString(), parsed: { amount: 5, payerName: 'X' }, ...extra });
  for (const cles of [(x: Record<string, unknown>) => clesRun(x, 's', log, '1'), (x: Record<string, unknown>) => clesFacture(x, 's', log, '1', 5)]) {
    const v1 = cles(p()), a = cles(p({ messageId: '123456789012345678', embedIndex: 0 })), b = cles(p({ messageId: '123456789012345678', embedIndex: 1 }));
    assert.notEqual(a.idBot, b.idBot);
    assert.equal(a.idBot, cles(p({ messageId: '123456789012345678', embedIndex: 0 })).idBot);   // stable au rejeu
    assert.ok(a.anciens.includes(v1.idBot));                                                   // une ligne d'avant la mise à jour bloque son rejeu
    assert.ok(!a.anciens.includes(b.idBot));                                                   // deux logs v2 ne se bloquent pas
    assert.equal(cles(p({ messageId: 'abc', embedIndex: 0 })).idBot, v1.idBot);                // champs invalides : clé d'avant
    assert.equal(cles(p({ messageId: '123456789012345678', embedIndex: -1 })).idBot, v1.idBot);
  }
});

test('deux ventes identiques à la même seconde (bot récent) : deux lignes ; le rejeu de l’une n’en ajoute pas', async () => {
  const mk = (i: number) => vente({ description: 'zz-test v2', messageId: '123456789012345999', embedIndex: i });
  await recevoirRun(mk(0)); await recevoirRun(mk(1)); await recevoirRun(mk(1));
  assert.equal(await prisma.run.count({ where: { jobId: 'zz-test', description: 'zz-test v2' } }), 2);
});

test('texte reçu : sans caractère nul ni demi-émoji, et la vente s’enregistre quand même', async () => {
  assert.equal(texteBorne(' a\0b ', 10), 'ab');
  assert.equal(texteBorne('ab😀', 3), 'ab\uFFFD');
  assert.equal(texteBorne('ab😀', 4), 'ab😀');
  await prisma.run.deleteMany({ where: { jobId: 'zz-test' } });
  await recevoirRun(vente({ description: 'zz-test\0 coupé', playerName: 'zz\0test' }, { itemLabel: 'z\0z' }));
  assert.equal(await prisma.run.count({ where: { jobId: 'zz-test' } }), 1);
});
