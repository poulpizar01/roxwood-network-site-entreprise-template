// ENTREPRISE — un devis devenu commande part avec elle à la purge (purge.ts, purgerCommandes), sur la base réelle : il porte
// l'identité Discord du client. Lignes de test préfixées « zz-test », datées de 2000, retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { purgerCommandes } from '../src/entreprise/purge.js';

after(async () => {
  await prisma.commande.deleteMany({ where: { nom: { startsWith: 'zz-test-purge' } } });
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test-purge' } } });
  await prisma.$disconnect();
});

test('purgerCommandes : le devis d’une commande effacée ou disparue est effacé, les autres documents restent', async () => {
  const fiche = async (cle: string, nature: string, statutPaiement: string) =>
    (await prisma.facture.create({ data: { source: 'manuel', clientNom: `zz-test-purge-${cle}`, nature, statutPaiement } })).id;
  const commande = (cle: string, statut: string, creeLe: string, devisId: number) => prisma.commande.create({
    data: { nom: `zz-test-purge-${cle}`, statut, creeLe: new Date(creeLe), origine: 'devis', devisId, reception: 'retrait', lignes: [], sousTotal: 0, total: 0 } });
  const ancienne = await fiche('ancienne', 'devis', 'COMMANDE'), recente = await fiche('recente', 'devis', 'COMMANDE');
  const enCours = await fiche('en-cours', 'devis', 'COMMANDE'), orphelin = await fiche('orphelin', 'devis', 'COMMANDE');
  const facture = await fiche('facture', 'facture', 'EN_ATTENTE'), attente = await fiche('attente', 'devis', 'EN_ATTENTE');
  await commande('ancienne', 'terminee', '2000-01-01', ancienne);
  await commande('recente', 'terminee', '2002-01-01', recente);
  await commande('en-cours', 'recue', '2000-01-01', enCours);

  await purgerCommandes(new Date('2001-01-01'));

  const restent = new Set((await prisma.facture.findMany({ where: { clientNom: { startsWith: 'zz-test-purge' } }, select: { id: true } })).map(f => f.id));
  assert.deepEqual([ancienne, orphelin, recente, enCours, facture, attente].map(id => restent.has(id)), [false, false, true, true, true, true]);
});
