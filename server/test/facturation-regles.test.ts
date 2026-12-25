// ENTREPRISE — facturation (routes/compta.ts, facture.ts) et droits d'écriture de la paie (routes/paie.ts), de bout en bout
// (base réelle, serveur Express éphémère) : contrôle selon la nature du document, date d'une facture qui compte et semaine
// verrouillée, statut, avoir unique, ligne de paie de l'acteur, paliers réservés à l'administrateur, hiérarchie des grades,
// commandes du bot simultanées, exclusions bornées à une période. Données « zz-test-fr », semaines de septembre 2024
// (2024-09-02 verrouillée par ce test). Tout est retiré à la fin.
import nodeTest, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { entreprise } from '../src/entreprise/index.js';
import { creerEcheancierPaiement, facturerEcheances } from '../src/entreprise/echeanciers.js';
import { facturesComptees, recevoirFactureCommande, transformerDevis } from '../src/entreprise/facture.js';
import { debutSemaineParis, finSemaineParis, jourDeSemaineParis, versDate } from '../src/entreprise/texte.js';
import { compta } from '../src/entreprise/routes/compta.js';
import { paie } from '../src/entreprise/routes/paie.js';

// sans la facturation ou la DOT (site.json) : tests sautés
const test = moduleActif('facturation') && moduleActif('dot') ? nodeTest : nodeTest.skip;

const CLIENT = 'zz-test-fr', VERROU = '2024-09-02', OUVERTE = '2024-09-09';
const PROFILS = {
  gest: { cle: 'zz-test-fg', position: 986, permissions: ['factures-voir', 'factures', 'compta-voir', 'compta'], discord: '990000000000001201' },
  devis: { cle: 'zz-test-fd', position: 987, permissions: ['devis-voir', 'devis'], discord: '990000000000001202' },
  paie: { cle: 'zz-test-fp', position: 986, permissions: ['paie-voir', 'paie'], discord: '990000000000001203' },
  admin: { cle: 'zz-test-fa', position: 984, permissions: ['admin'], discord: '990000000000001204' },
};
const G_HAUT = 'zz-test-fh', G_BAS = 'zz-test-fb';   // grades au-dessus et au-dessous de « paie »
const AUTRE = '990000000000001209';
const ids: Record<string, number> = {};
let srv: ReturnType<ReturnType<typeof express>['listen']>, url = '', moi = 0, autre = 0;
const cles = () => [...Object.values(PROFILS).map(p => p.cle), G_HAUT, G_BAS];

async function nettoyer() {
  const fiches = (await prisma.employe.findMany({ where: { idUnique: { startsWith: CLIENT } }, select: { id: true } })).map(e => e.id);
  await prisma.primeEmployeSemaine.deleteMany({ where: { employeId: { in: fiches } } });
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: CLIENT }, avoirDeId: { not: null } } });
  await prisma.facture.deleteMany({ where: { OR: [{ clientNom: { startsWith: CLIENT } }, { idBot: { startsWith: CLIENT } }] } });
  await prisma.declarationDot.deleteMany({ where: { semaine: versDate(VERROU) } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: CLIENT } } });
  await prisma.compte.deleteMany({ where: { discordId: { in: Object.values(PROFILS).map(p => p.discord) } } });
  await prisma.runsQuotaGrade.deleteMany({ where: { gradeCle: { in: cles() } } });
  await prisma.grade.deleteMany({ where: { cle: { in: cles() } } });
}

before(async () => {
  declarerParametres(entreprise.parametres);
  await nettoyer();
  await prisma.grade.createMany({ data: [
    ...Object.values(PROFILS).map(g => ({ cle: g.cle, libelle: g.cle, position: g.position, permissions: g.permissions })),
    { cle: G_HAUT, libelle: G_HAUT, position: 985 }, { cle: G_BAS, libelle: G_BAS, position: 988 },
  ] });
  await chargerGrades();
  for (const [nom, p] of Object.entries(PROFILS)) ids[nom] = (await prisma.compte.create({ data: { discordId: p.discord, pseudo: `${CLIENT}-${nom}`, statut: 'valide', gradeCle: p.cle } })).id;
  const fiche = (suffixe: string, discordId: string) => prisma.employe.create({ data: { idUnique: `${CLIENT}-${suffixe}`, idUniqueNormalise: `${CLIENT}-${suffixe}`, prenom: 'Zz', nom: suffixe, gradeCle: G_BAS, discordId } });
  moi = (await fiche('moi', PROFILS.gest.discord)).id;
  autre = (await fiche('autre', AUTRE)).id;
  await prisma.declarationDot.create({ data: { semaine: versDate(VERROU), statut: 'auto', resume: {}, salaries: [], ecritures: [] } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: ids[String(req.get('x-profil'))] }; next(); });
  app.use(compta); app.use(paie);
  srv = app.listen(0);
  url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
after(async () => { srv?.close(); await nettoyer(); await chargerGrades(); await prisma.$disconnect(); });

const appeler = (profil: string, methode: string, chemin: string, corps?: unknown) =>
  fetch(url + chemin, { method: methode, headers: { 'content-type': 'application/json', 'x-profil': profil }, body: corps ? JSON.stringify(corps) : undefined });
const doc = (extra: Record<string, unknown>) => prisma.facture.create({ data: { source: 'manuel', clientNom: CLIENT, numeroFacture: CLIENT, sousTotal: 1000, total: 1000, statutPaiement: 'EN_ATTENTE', dateFacture: new Date('2024-09-10T10:00:00Z'), ...extra } });
const dateDe = async (id: number) => jourDeSemaineParis((await prisma.facture.findUniqueOrThrow({ where: { id } })).dateFacture);

// ---------- nature du document ----------
test('un devis ne se modifie ni ne se supprime avec la seule permission des factures, et inversement', async () => {
  const d = await doc({ nature: 'devis' }), f = await doc({});
  const corps = { dateFacture: '2024-09-11', articles: [] };
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${d.id}`, corps)).status, 403);
  assert.equal((await appeler('gest', 'DELETE', `/api/compta/factures/${d.id}`)).status, 403);
  assert.equal((await appeler('devis', 'PATCH', `/api/compta/factures/${f.id}`, corps)).status, 403);
  assert.equal((await appeler('devis', 'DELETE', `/api/compta/factures/${f.id}`)).status, 403);
  assert.equal(await prisma.facture.count({ where: { id: { in: [d.id, f.id] } } }), 2, 'rien n’a été supprimé');
});

// ---------- date d'une facture et semaine verrouillée ----------
test('une facture qui compte ne quitte pas une semaine verrouillée et n’y entre pas ; jamais datée dans le futur', async () => {
  const figee = await doc({ source: 'monitoring', employeId: autre, dateFacture: new Date('2024-09-03T10:00:00Z') });
  const ouverte = await doc({ source: 'monitoring', employeId: autre });
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${figee.id}`, { dateFacture: '2024-09-10' })).status, 409);
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${ouverte.id}`, { dateFacture: '2024-09-03' })).status, 409);
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${ouverte.id}`, { dateFacture: '2099-01-01' })).status, 400);
  assert.deepEqual([await dateDe(figee.id), await dateDe(ouverte.id)], ['2024-09-03', '2024-09-10'], 'dates inchangées');
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${ouverte.id}`, { dateFacture: '2024-09-11' })).status, 200, 'd’une semaine ouverte à la même : accepté');
});

test('on ne change pas la date d’une facture créditée à sa propre fiche', async () => {
  const f = await doc({ source: 'monitoring', employeId: moi });
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${f.id}`, { dateFacture: '2024-09-11' })).status, 403);
});

// ---------- statut ----------
test('statut : une facture de la boutique ne s’annule pas ici, une facture payée avec avoir ne change plus, un devis ne se paie pas, une facture du bot ne se corrige pas', async () => {
  const boutique = await doc({ source: 'boutique' });
  const payee = await doc({ statutPaiement: 'PAYEE' });
  await doc({ clientNom: `${CLIENT} avoir`, avoirDeId: payee.id, sousTotal: -1000, total: -1000, statutPaiement: 'PAYEE' });
  const devis = await doc({ nature: 'devis' }), bot = await doc({ source: 'monitoring', statutPaiement: 'PAID' });
  const statut = (id: number, s: string) => appeler('gest', 'POST', `/api/compta/factures/${id}/statut`, { statut: s }).then(r => r.status);
  assert.deepEqual([await statut(boutique.id, 'ANNULEE'), await statut(payee.id, 'EN_ATTENTE'), await statut(devis.id, 'PAYEE'), await statut(bot.id, 'ANNULEE')], [409, 409, 409, 403]);
  assert.equal(await statut(boutique.id, 'PAYEE'), 200, 'payée / en attente restent possibles pour la boutique');
  // facture manuelle annulée par un avoir : elle ne redevient ni « en attente » ni « payée »
  const compensee = await doc({ statutPaiement: 'ANNULEE' });
  await doc({ clientNom: `${CLIENT} avoir`, avoirDeId: compensee.id, sousTotal: -1000, total: -1000, statutPaiement: 'PAYEE' });
  assert.deepEqual([await statut(compensee.id, 'EN_ATTENTE'), await statut(compensee.id, 'PAYEE')], [409, 409]);
});

// ENTREPRISE.md, Verrou de semaine : une semaine verrouillée est verrouillée — aucune facture n'y entre, n'en sort, ne s'y annule
// ni n'y change de montant, même sans employé crédité (elle compte dans le total de l'équipe).
test('semaine verrouillée : une facture n’y est ni créée, ni annulée, ni rétablie, ni modifiée, ni supprimée', async () => {
  const f = await doc({ employeId: autre, dateFacture: new Date('2024-09-03T10:00:00Z') });
  const manuelle = await doc({ dateFacture: new Date('2024-09-03T10:00:00Z') });
  const annulee = await doc({ statutPaiement: 'ANNULEE', dateFacture: new Date('2024-09-03T10:00:00Z') });
  const ligne = { clientNom: CLIENT, articles: [{ name: 'zz', quantity: 1, unitPrice: 5000 }] };
  assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${f.id}/statut`, { statut: 'ANNULEE' })).status, 409, 'annuler');
  assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${annulee.id}/statut`, { statut: 'EN_ATTENTE' })).status, 409, 'rétablir');
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${manuelle.id}`, { ...ligne, dateFacture: '2024-09-03' })).status, 409, 'montants');
  assert.equal((await appeler('gest', 'PATCH', `/api/compta/factures/${manuelle.id}`, { ...ligne, dateFacture: '2024-09-10' })).status, 409, 'date, sans employé');
  assert.equal((await appeler('gest', 'DELETE', `/api/compta/factures/${manuelle.id}`)).status, 409, 'suppression');
  assert.equal((await appeler('gest', 'POST', '/api/compta/factures', { ...ligne, dateFacture: '2024-09-04' })).status, 409, 'création');
  const apres = await prisma.facture.findMany({ where: { id: { in: [f.id, manuelle.id, annulee.id] } }, orderBy: { id: 'asc' } });
  assert.deepEqual(apres.map(x => [x.statutPaiement, x.total, jourDeSemaineParis(x.dateFacture)]), [['EN_ATTENTE', 1000, '2024-09-03'], ['EN_ATTENTE', 1000, '2024-09-03'], ['ANNULEE', 1000, '2024-09-03']]);
  assert.equal(await prisma.facture.count({ where: { clientNom: CLIENT, dateFacture: { gte: new Date('2024-09-04T00:00:00Z'), lt: new Date('2024-09-05T00:00:00Z') } } }), 0);
  assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${f.id}/statut`, { statut: 'PAYEE' })).status, 200, '« payée » ne change aucun total : permis');
});

// ---------- avoir ----------
test('avoir : seulement sur une facture payée, et un seul même si deux demandes arrivent ensemble', async () => {
  const semaine = jourDeSemaineParis(debutSemaineParis());
  if (await prisma.declarationDot.findUnique({ where: { semaine: versDate(semaine) } })) return;   // semaine en cours déjà figée : l'avoir y serait refusé
  const attente = await doc({});
  assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${attente.id}/avoir`, {})).status, 403);
  const payee = await doc({ statutPaiement: 'PAYEE', employeId: autre });
  const statuts = (await Promise.all([1, 2, 3].map(() => appeler('gest', 'POST', `/api/compta/factures/${payee.id}/avoir`, {})))).map(r => r.status).sort();
  // les suivantes voient un avoir déjà émis (409) ou la facture déjà annulée (403) : jamais un second avoir, jamais un 500
  assert.equal(statuts.filter(s => s === 201).length, 1, `statuts ${statuts}`);
  assert.ok(statuts.every(s => s === 201 || s === 403 || s === 409), `statuts ${statuts}`);
  const avoirs = await prisma.facture.findMany({ where: { avoirDeId: payee.id } });
  assert.equal(avoirs.length, 1);
  assert.deepEqual([avoirs[0]!.total, avoirs[0]!.employeId, jourDeSemaineParis(debutSemaineParis(jourDeSemaineParis(avoirs[0]!.dateFacture)))], [-1000, autre, semaine], 'montant opposé, même employé, daté de la semaine en cours');
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: payee.id } })).statutPaiement, 'ANNULEE');
});

// la requête part pendant qu'une autre transaction tient la facture : elle doit attendre puis juger l'état validé, pas celui d'avant
async function pendant(id: number, ecrire: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<unknown>, requete: () => Promise<Response>) {
  let reponse!: Promise<Response>;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM factures WHERE id = ${id} FOR UPDATE`;
    await ecrire(tx);
    reponse = requete();
    await new Promise(r => setTimeout(r, 500));
  });
  return (await reponse).status;
}

test('avoir et modification en même temps : le statut et l’avoir se relisent dans la transaction', async () => {
  const semaine = jourDeSemaineParis(debutSemaineParis());
  if (await prisma.declarationDot.findUnique({ where: { semaine: versDate(semaine) } })) return;
  const payee = await doc({ statutPaiement: 'PAYEE' });
  assert.equal(await pendant(payee.id,
    tx => tx.facture.update({ where: { id: payee.id }, data: { statutPaiement: 'EN_ATTENTE' } }),
    () => appeler('gest', 'POST', `/api/compta/factures/${payee.id}/avoir`, {})), 403, 'repassée « en attente » : pas d’avoir');
  assert.equal(await prisma.facture.count({ where: { avoirDeId: payee.id } }), 0);
  const modifiee = await doc({ statutPaiement: 'PAYEE' });
  assert.equal(await pendant(modifiee.id,
    tx => tx.facture.create({ data: { source: 'manuel', clientNom: `${CLIENT} avoir`, avoirDeId: modifiee.id, sousTotal: -1000, total: -1000, statutPaiement: 'PAYEE', dateFacture: new Date('2024-09-10T10:00:00Z') } }),
    () => appeler('gest', 'PATCH', `/api/compta/factures/${modifiee.id}`, { dateFacture: '2024-09-10', clientNom: CLIENT, articles: [{ name: 'zz', quantity: 1, unitPrice: 5000 }] })), 409, 'avoir émis entre-temps : montants figés');
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: modifiee.id } })).total, 1000);
});

// ---------- ligne de paie ----------
test('ni prime ni « payé » sur sa propre ligne ; la ligne d’un autre se règle', async () => {
  assert.equal((await appeler('gest', 'PUT', `/api/compta/dot/salaries/${moi}/prime?semaine=${OUVERTE}`, { montant: 999 })).status, 403);
  assert.equal((await appeler('gest', 'PUT', `/api/compta/dot/salaries/${moi}/paye?semaine=${VERROU}`, { paye: true })).status, 403);
  assert.equal((await appeler('gest', 'PUT', `/api/compta/dot/salaries/${autre}/prime?semaine=${OUVERTE}`, { montant: 250 })).status, 200);
  assert.equal(await prisma.primeEmployeSemaine.count({ where: { employeId: moi } }), 0);
  assert.equal((await prisma.primeEmployeSemaine.findFirstOrThrow({ where: { employeId: autre } })).montant, 250);
  assert.equal((await appeler('gest', 'PUT', `/api/compta/dot/salaries/${autre}/prime?semaine=${VERROU}`, { montant: 1 })).status, 409, 'semaine verrouillée');
});

// ---------- paie ----------
test('paliers communs : refusés à qui a « paie » sans être administrateur ; l’administrateur passe la garde', async () => {
  assert.equal((await appeler('paie', 'PUT', '/api/paie/paliers', { run: [], facture: [] })).status, 403);
  assert.equal((await appeler('admin', 'PUT', '/api/paie/paliers', { run: [{ seuil: -1, prime: 0 }], facture: [] })).status, 400, 'corps invalide : refusé après la garde, rien d’écrit');
});

test('quota, salaire et taux horaire : seulement pour un grade sous le sien', async () => {
  for (const grade of [G_HAUT, PROFILS.paie.cle]) {
    assert.equal((await appeler('paie', 'PUT', `/api/paie/grades/${grade}/quota/run`, { quota: 0 })).status, 403, `quota ${grade}`);
    assert.equal((await appeler('paie', 'PUT', `/api/paie/grades/${grade}/salaire`, { salaireActif: false })).status, 403, `salaire ${grade}`);
    assert.equal((await appeler('paie', 'PUT', `/api/paie/grades/${grade}/taux-horaire`, { tauxHoraire: 0 })).status, 403, `taux ${grade}`);
  }
  assert.equal((await appeler('paie', 'PUT', `/api/paie/grades/${G_BAS}/quota/run`, { quota: 0 })).status, 200);
});

// ---------- devis et commandes du bot simultanés ----------
test('un devis transformé deux fois en même temps ne devient facture qu’une fois', async () => {
  const d = await doc({ nature: 'devis' });
  const r = await Promise.allSettled([transformerDevis(d.id), transformerDevis(d.id)]);
  assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected']);
});

test('commande du bot : deux livraisons simultanées laissent la plus récente ; un montant négatif est ignoré', async () => {
  const cmd = (orderId: string, sentAt: string, paymentStatus: string, total = 10) => ({ guildId: '', eventType: 'order.updated', sentAt, payload: { orderId, paymentStatus, total, subtotal: total, customerId: CLIENT, items: [] } });
  const t = Date.now();
  await Promise.all([recevoirFactureCommande(cmd(`${CLIENT}-a`, new Date(t - 60_000).toISOString(), 'UNPAID')), recevoirFactureCommande(cmd(`${CLIENT}-a`, new Date(t - 30_000).toISOString(), 'PAID'))]);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { idBot: `${CLIENT}-a` } })).statutPaiement, 'PAID');
  await recevoirFactureCommande(cmd(`${CLIENT}-neg`, new Date(t).toISOString(), 'PAID', -5));
  assert.equal(await prisma.facture.count({ where: { idBot: `${CLIENT}-neg` } }), 0);
});

// ---------- exclusions bornées à une période ----------
test('facture annulée une semaine, son avoir la suivante : chaque semaine compte pareil, bornée ou non', async () => {
  const f = await doc({ clientNom: `${CLIENT} bornes`, statutPaiement: 'ANNULEE', total: 700, sousTotal: 700, dateFacture: new Date('2024-09-17T10:00:00Z') });
  await doc({ clientNom: `${CLIENT} bornes`, avoirDeId: f.id, total: -700, sousTotal: -700, statutPaiement: 'PAYEE', dateFacture: new Date('2024-09-24T10:00:00Z') });
  for (const [semaine, attendu] of [['2024-09-16', 700], ['2024-09-23', -700]] as const) {
    const debut = debutSemaineParis(semaine), fin = finSemaineParis(debut);
    const somme = async (c: object) => (await prisma.facture.aggregate({ where: { clientNom: `${CLIENT} bornes`, dateFacture: { gte: debut, lt: fin }, ...c }, _sum: { total: true } }))._sum.total;
    assert.deepEqual([await somme(await facturesComptees(debut, fin)), await somme(await facturesComptees())], [attendu, attendu], semaine);
  }
});

// ---------- suppression, rétablissement, modification concurrente ----------
test('ni une facture qui a un avoir ni l’avoir ne se suppriment', async () => {
  const f = await doc({ statutPaiement: 'ANNULEE' });
  const a = await doc({ avoirDeId: f.id, statutPaiement: 'PAYEE', total: -1000, sousTotal: -1000 });
  assert.equal((await appeler('gest', 'DELETE', `/api/compta/factures/${f.id}`)).status, 409, 'originale');
  assert.equal((await appeler('gest', 'DELETE', `/api/compta/factures/${a.id}`)).status, 409, 'avoir');
  assert.equal(await prisma.facture.count({ where: { id: { in: [f.id, a.id] } } }), 2);
});

test('liste des factures : une facture annulée est marquée hors du total, sauf si un avoir la compense', async () => {
  const due = await doc({}), annulee = await doc({ statutPaiement: 'ANNULEE' }), remboursee = await doc({ statutPaiement: 'ANNULEE' });
  const avoir = await doc({ total: -1000, avoirDeId: remboursee.id });
  const { factures } = await (await appeler('gest', 'GET', '/api/compta/factures?semaine=2024-09-09')).json() as { factures: { id: number; comptee: boolean }[] };
  assert.deepEqual([due, annulee, remboursee, avoir].map(f => factures.find(x => x.id === f.id)?.comptee), [true, false, true, true]);
});

test('une facture de contrat ne se rétablit pas si sa période a été refacturée', async () => {
  const c = await prisma.contrat.create({ data: { partie: 'client', partenaire: CLIENT, montant: 1000, periodicite: 'hebdomadaire', dateDebut: versDate('2024-09-09') } });
  try {
    const periode = { contratId: c.id, periodeDebut: versDate('2024-09-09'), periodeFin: versDate('2024-09-15') };
    const a = await doc({ ...periode, statutPaiement: 'ANNULEE' }), b = await doc(periode);
    assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${a.id}/statut`, { statut: 'EN_ATTENTE' })).status, 409);
    await prisma.facture.update({ where: { id: b.id }, data: { statutPaiement: 'ANNULEE' } });
    assert.equal((await appeler('gest', 'POST', `/api/compta/factures/${a.id}/statut`, { statut: 'EN_ATTENTE' })).status, 200);
  } finally {
    await prisma.facture.deleteMany({ where: { contratId: c.id } });
    await prisma.contrat.delete({ where: { id: c.id } });
  }
});

test('une facture de plan libre ne se rétablit pas si son échéance a été refacturée', async () => {
  const p = await prisma.echeancier.create({ data: { type: 'facturation', partenaire: CLIENT, echeances: { create: { datePrevue: versDate('2024-09-09'), montant: 1000 } } }, include: { echeances: true } });
  const id = p.echeances[0].id, crees: number[] = [];
  const statut = (f: number, s: string) => appeler('gest', 'POST', `/api/compta/factures/${f}/statut`, { statut: s }).then(r => r.status);
  try {
    const [a] = await facturerEcheances(p.id, [id], 1, crees);
    assert.equal(await statut(a, 'ANNULEE'), 200);
    const [b] = await facturerEcheances(p.id, [id], 1);
    crees.push(b);
    assert.equal(await statut(a, 'EN_ATTENTE'), 409);
    assert.equal(await statut(b, 'ANNULEE'), 200);
    const [d] = await facturerEcheances(p.id, [id], 1);   // refacturée une seconde fois : la première reste bloquée
    crees.push(d);
    assert.equal(await statut(a, 'EN_ATTENTE'), 409);
    assert.equal(await statut(d, 'ANNULEE'), 200);
    assert.equal(await statut(a, 'EN_ATTENTE'), 200);
    assert.equal((await prisma.echeance.findUniqueOrThrow({ where: { id } })).factureId, a);   // elle reprend son échéance
    assert.equal(await statut(d, 'EN_ATTENTE'), 409);
    await assert.rejects(facturerEcheances(p.id, [id], 1), /déjà été facturée/);
  } finally {
    await prisma.echeancier.delete({ where: { id: p.id } });
    await prisma.facture.deleteMany({ where: { id: { in: crees } } });
  }
});

test('plan de règlement créé pendant la modification de la facture : au nouveau total', async () => {
  const f = await doc({});
  let plan!: ReturnType<typeof creerEcheancierPaiement>;
  await prisma.$transaction(async tx => {
    await tx.facture.update({ where: { id: f.id }, data: { total: 1500, sousTotal: 1500 } });
    plan = creerEcheancierPaiement(f.id, { premiere: '2024-09-10', nombre: 3, rythme: 'mensuel' }, 1);
    await new Promise(r => setTimeout(r, 500));
  });
  const { id } = await plan;
  assert.equal((await prisma.echeance.aggregate({ where: { echeancierId: id }, _sum: { montant: true } }))._sum.montant, 1500);
  await prisma.echeancier.delete({ where: { id } });
});

test('un devis accepté pendant sa modification n’est pas réécrit', async () => {
  const d = await doc({ nature: 'devis' });
  let reponse!: ReturnType<typeof appeler>;
  // la ligne est tenue par une autre transaction : la requête lit l'ancien devis, puis attend le verrou
  await prisma.$transaction(async tx => {
    await tx.facture.update({ where: { id: d.id }, data: { nature: 'facture', issueDuDevis: true } });
    reponse = appeler('devis', 'PATCH', `/api/compta/factures/${d.id}`, { dateFacture: '2024-09-10', clientNom: CLIENT, articles: [{ name: 'a', quantity: 1, unitPrice: 8000 }] });
    await new Promise(r => setTimeout(r, 500));
  });
  assert.equal((await reponse).status, 409);
  assert.equal((await prisma.facture.findUniqueOrThrow({ where: { id: d.id } })).total, 1000);
});
