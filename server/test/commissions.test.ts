// ENTREPRISE — commission de l'émetteur d'une facture (commission.ts, routes/compta.ts, dot.ts), de bout en bout (base
// réelle, serveur Express éphémère) : taux zéro, base après réduction et hors livraison, taux figé, correction du montant
// ou de l'émetteur, devis transformé, annulation, suppression, primes à part, verrouillage et régularisation après avoir.
// Données « zz-test-com » ; semaines d'août 2024 (2024-08-05 et 2024-08-12, verrouillées en cours de test) et semaine en
// cours pour l'avoir (daté d'aujourd'hui). Tout est retiré à la fin, le taux remis comme il était.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { entreprise } from '../src/entreprise/index.js';
import { CLE_COMMISSION, lireTaux, montantCommission } from '../src/entreprise/commission.js';
import { construireEtVerrouiller, fichesPaiePubliees, publierFichesPaie, resumeDot, salariesDot } from '../src/entreprise/dot.js';
import { recevoirFactureCommande, transformerDevis } from '../src/entreprise/facture.js';
import { jourParis, versDate } from '../src/entreprise/texte.js';
import { semaineDe } from '../src/entreprise/verrou-semaine.js';
import { compta } from '../src/entreprise/routes/compta.js';

const test = moduleActif('facturation') && moduleActif('dot') ? nodeTest : nodeTest.skip;

const CLIENT = 'zz-test-com', S1 = '2024-08-05', S2 = '2024-08-12';
const PROFILS = {
  gest: { cle: 'zz-test-cg', position: 980, permissions: ['factures-voir', 'factures', 'devis-voir', 'devis', 'compta-voir', 'compta', 'facturation-parametrer', 'paie-voir', 'paie'], discord: '990000000000001301' },
  sansPaie: { cle: 'zz-test-cs', position: 981, permissions: ['factures-voir', 'factures', 'facturation-parametrer'], discord: '990000000000001302' },
};
const G_BAS = 'zz-test-cb';
const ids: Record<string, number> = {};
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '', lea = 0, hugo = 0, sansLien = 0, chef = 0, tauxAvant: string | null = null;
const cles = () => [...Object.values(PROFILS).map(p => p.cle), G_BAS];

async function nettoyer() {
  const fiches = (await prisma.employe.findMany({ where: { idUnique: { startsWith: CLIENT } }, select: { id: true } })).map(e => e.id);
  await prisma.primeEmployeSemaine.deleteMany({ where: { employeId: { in: fiches } } });
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: CLIENT }, avoirDeId: { not: null } } });
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: CLIENT } } });
  await prisma.declarationDot.deleteMany({ where: { semaine: { in: [versDate(S1), versDate(S2)] } } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: CLIENT } } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(PROFILS).map(p => p.discord) } } });
  await prisma.grade.deleteMany({ where: { cle: { in: cles() } } });
}

before(async () => {
  declarerParametres(entreprise.parametres);
  await nettoyer();
  tauxAvant = reglage(CLE_COMMISSION) ?? null;
  await definirReglage(CLE_COMMISSION, null);
  await prisma.grade.createMany({ data: [
    ...Object.values(PROFILS).map(g => ({ cle: g.cle, libelle: g.cle, position: g.position, permissions: g.permissions })),
    { cle: G_BAS, libelle: G_BAS, position: 989 },
  ] });
  await chargerGrades();
  for (const [nom, p] of Object.entries(PROFILS)) ids[nom] = (await prisma.compte.create({ data: { discordId: p.discord, pseudo: `${CLIENT}-${nom}`, statut: 'valide', gradeCle: p.cle } })).id;
  const fiche = async (suffixe: string, discordId: string | null = `99000000000000131${suffixe.length}`, gradeCle = G_BAS) => (await prisma.employe.create({ data: { discordId, idUnique: `${CLIENT}-${suffixe}`, idUniqueNormalise: `${CLIENT}-${suffixe}`, prenom: 'Zz', nom: suffixe, gradeCle } })).id;
  lea = await fiche('lea');
  hugo = await fiche('hugo');
  sansLien = await fiche('sanslien', null);
  chef = await fiche('direction', undefined, PROFILS.gest.cle);   // même grade que « gest » : pas sous lui
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: ids[String(req.get('x-profil'))] }; next(); });
  app.use(compta);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => { srv?.close(); await nettoyer(); await definirReglage(CLE_COMMISSION, tauxAvant); await chargerGrades(); await prisma.$disconnect(); });

const appeler = (methode: string, chemin: string, corps?: unknown, profil = 'gest') =>
  fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-profil': profil }, body: corps ? JSON.stringify(corps) : undefined });
const regler = async (commission: number, profil = 'gest') => (await appeler('PUT', '/api/compta/facturation/reglages', { rib: '', commission }, profil)).status;
// 1 100 $ d'articles, 10 $ de livraison, 10 % de réduction : base de la commission 990 $
const corps = (extra: Record<string, unknown> = {}) => ({ clientNom: CLIENT, dateFacture: '2024-08-06', livraison: 10, reductionPourcentage: 10, articles: [{ name: 'a', quantity: 1, unitPrice: 1100 }], ...extra });
const creer = async (extra: Record<string, unknown> = {}) => {
  const r = await appeler('POST', '/api/compta/factures', corps(extra));
  assert.equal(r.status, 201, await r.clone().text());
  return ((await r.json()) as { id: number }).id;
};
const detail = async (id: number) => (await (await appeler('GET', `/api/compta/factures/${id}`)).json()) as { commission: null | { taux?: number; montant?: number; emetteurId?: number; verrouillee?: boolean; regularisation?: { montant: number; semaine: string } | null } };
const du = async (semaine: string, employeId: number) => (await salariesDot(semaine)).agents.find(a => a.employeId === employeId)!.commission;

test('calcul : après réduction, hors livraison, au dixième près', () => {
  assert.equal(montantCommission({ sousTotal: 1000, reduction: 0, commissionTaux: 50 }), 50);
  assert.equal(montantCommission({ sousTotal: 1100, reduction: 110, commissionTaux: 50 }), 50);   // 49,50 $ arrondi
  assert.equal(montantCommission({ sousTotal: 1000, reduction: 0, commissionTaux: null }), 0);
  assert.equal(lireTaux('5.5'), 55);
  for (const v of [-1, 101, 5.55, '', 'x', null]) assert.throws(() => lireTaux(v));
});

test('taux zéro : aucune commission, et pas d’émetteur à choisir', async () => {
  const id = await creer();
  assert.equal((await detail(id)).commission, null);
  assert.equal((await appeler('POST', '/api/compta/factures', corps({ emetteurId: lea }))).status, 409);
  await prisma.facture.delete({ where: { id } });
});

test('le taux demande aussi « Gérer la paie » ; le RIB seul reste permis', async () => {
  assert.equal(await regler(5, 'sansPaie'), 403);
  assert.equal((await appeler('PUT', '/api/compta/facturation/reglages', { rib: '' }, 'sansPaie')).status, 200);
  assert.equal(await regler(5), 200);
});

let figee = 0;
test('taux figé ; correction du montant et de l’émetteur ; annulation et suppression', async () => {
  const id = await creer({ emetteurId: lea });
  assert.equal(await du(S1, lea), 50);
  assert.equal(await regler(3), 200);
  assert.equal((await appeler('PATCH', `/api/compta/factures/${id}`, corps({ articles: [{ name: 'a', quantity: 1, unitPrice: 2000 }], reductionPourcentage: 0 }))).status, 200);
  assert.equal(await du(S1, lea), 100, 'recalculée à 5 %, pas à 3 %');
  assert.equal((await appeler('PATCH', `/api/compta/factures/${id}`, corps({ emetteurId: hugo }))).status, 200);
  assert.deepEqual([await du(S1, lea), await du(S1, hugo)], [0, 50]);
  assert.equal((await appeler('POST', `/api/compta/factures/${id}/statut`, { statut: 'ANNULEE' })).status, 200);
  assert.equal(await du(S1, hugo), 0);
  assert.equal((await appeler('POST', `/api/compta/factures/${id}/statut`, { statut: 'EN_ATTENTE' })).status, 200);
  assert.equal((await appeler('DELETE', `/api/compta/factures/${id}`)).status, 200);
  assert.equal(await du(S1, hugo), 0);
  assert.equal(await regler(5), 200);
});

test('émetteur : jamais une fiche sans ID Discord, et celui d’un grade égal ou supérieur ne se retire pas', async () => {
  assert.equal((await appeler('POST', '/api/compta/factures', corps({ emetteurId: sansLien }))).status, 409);
  const id = await creer({ emetteurId: chef });
  for (const emetteurId of [hugo, null]) assert.equal((await appeler('PATCH', `/api/compta/factures/${id}`, corps({ emetteurId }))).status, 403);
  assert.equal((await appeler('PATCH', `/api/compta/factures/${id}`, corps({ emetteurId: chef }))).status, 200, 'émetteur inchangé : la facture se corrige');
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id } })).emetteurId, chef);
  await prisma.facture.delete({ where: { id } });
});

test('date d’une facture créditée : seulement à une fiche reliée et sous son grade', async () => {
  for (const [employeId, attendu] of [[chef, 403], [sansLien, 409], [lea, 200]]) {
    const f = await prisma.facture.create({ data: { source: 'monitoring', clientNom: CLIENT, total: 100, statutPaiement: 'PAID', employeId, dateFacture: new Date('2024-08-06T10:00:00Z') } });
    assert.equal((await appeler('PATCH', `/api/compta/factures/${f.id}`, { dateFacture: '2024-08-07' })).status, attendu);
    await prisma.facture.delete({ where: { id: f.id } });
  }
});

test('commande du bot renvoyée après un avoir : montants et statut gardés, le net reste nul', async () => {
  const orderId = `${CLIENT}-commande`;
  const envoi = (statut: string, total: number, ilYA: number) => recevoirFactureCommande({ guildId: '', eventType: 'order.updated', sentAt: new Date(Date.now() - ilYA).toISOString(),
    payload: { orderId, customerId: CLIENT, subtotal: total, total, paymentStatus: statut, status: 'DONE', items: [] } });
  await envoi('PAID', 1000, 60_000);
  const { id } = await prisma.facture.findUniqueOrThrow({ where: { idBot: orderId } });
  assert.equal((await appeler('POST', `/api/compta/factures/${id}/avoir`)).status, 201);
  await envoi('UNPAID', 1200, 0);
  const f = await prisma.facture.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([f.total, f.sousTotal, f.statutPaiement], [1000, 1000, 'PAID']);
  const net = await prisma.facture.aggregate({ where: { OR: [{ id }, { avoirDeId: id }] }, _sum: { total: true } });
  assert.equal(net._sum.total, 0);
});

test('devis : pas d’émetteur avant la transformation, taux figé à la transformation', async () => {
  assert.equal((await appeler('POST', '/api/compta/factures', corps({ nature: 'devis', emetteurId: lea }))).status, 409);
  const id = await creer({ nature: 'devis' });
  await transformerDevis(id);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id } })).commissionTaux, 50);
  assert.equal((await appeler('PATCH', `/api/compta/factures/${id}`, corps({ dateFacture: jourParis(), emetteurId: lea }))).status, 200);
  assert.equal((await detail(id)).commission?.montant, 50);
  await prisma.facture.delete({ where: { id } });
});

test('une facture d’avant la commission reste sans commission', async () => {
  const f = await prisma.facture.create({ data: { source: 'manuel', clientNom: CLIENT, sousTotal: 1000, total: 1000, statutPaiement: 'EN_ATTENTE', dateFacture: new Date('2024-08-06T10:00:00Z') } });
  assert.equal((await appeler('PATCH', `/api/compta/factures/${f.id}`, corps({ emetteurId: lea }))).status, 409);
  await prisma.facture.delete({ where: { id: f.id } });
});

test('DOT : salaire et prime à part, la commission comptée une fois dans les charges', async () => {
  figee = await creer({ emetteurId: lea });
  await prisma.primeEmployeSemaine.create({ data: { employeId: lea, semaine: versDate(S1), montant: 200 } });
  const agent = (await salariesDot(S1)).agents.find(a => a.employeId === lea)!;
  assert.deepEqual([agent.salaireTotal, agent.commission, agent.prime, agent.facture], [0, 50, 200, 0]);
  const resume = await resumeDot(S1);
  const agents = (await salariesDot(S1)).agents;
  assert.equal(resume.salairesSemaine, agents.reduce((s, a) => s + a.salaireTotal + a.commission, 0));
  assert.equal(resume.montantPrimes, agents.reduce((s, a) => s + a.prime, 0));
});

test('semaine verrouillée : commission figée, puis avoir signalé sans toucher la fiche de paie', async () => {
  await prisma.facture.update({ where: { id: figee }, data: { statutPaiement: 'PAYEE' } });
  await construireEtVerrouiller(S1, null, 'auto');
  await publierFichesPaie(S1);
  assert.equal((await appeler('PATCH', `/api/compta/factures/${figee}`, corps({ emetteurId: hugo }))).status, 409);
  assert.equal((await appeler('POST', '/api/compta/factures', corps({ emetteurId: hugo }))).status, 409);
  assert.equal((await detail(figee)).commission?.verrouillee, true);

  const r = await appeler('POST', `/api/compta/factures/${figee}/avoir`);
  assert.equal(r.status, 201, await r.clone().text());
  const avoir = ((await r.json()) as { id: number }).id;
  assert.deepEqual([(await detail(avoir)).commission?.regularisation?.montant, (await detail(figee)).commission?.regularisation?.semaine], [50, S1]);
  const resume = await (await appeler('GET', `/api/compta/dot/resume?semaine=${semaineDe(new Date())}`)).json() as { regularisations: { avoirId: number; montant: number }[] };
  assert.equal(resume.regularisations.find(x => x.avoirId === avoir)?.montant, 50);
  const fiche = (await fichesPaiePubliees(lea)).find(x => x.semaine === S1)!;
  assert.equal(fiche.commission, 50);
});
