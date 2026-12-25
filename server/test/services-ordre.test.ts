// ENTREPRISE — prises et fins de service reçues dans le désordre (services.ts, recevoirDuty), sur la base réelle : fin et
// prise au même instant, quelle que soit leur ordre d'arrivée, ne laissent pas un service de 0 min ; une fiche inactive
// n'est pas créditée. Lignes de test sur des ID Discord « 9000000000000009xx », retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { recevoirDuty } from '../src/entreprise/services.js';

const min = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const duty = (discordId: string, direction: 'in' | 'out', logTimestamp: string) =>
  ({ guildId: '', eventType: 'monitoring.duty', sentAt: logTimestamp, payload: { playerDiscord: discordId, playerName: 'zz-test', logTimestamp, parsed: { direction } } }) as never;
const lignes = (discordId: string) => prisma.service.findMany({ where: { discordId }, orderBy: { debut: 'asc' } });

after(async () => {
  await prisma.service.deleteMany({ where: { discordId: { startsWith: '90000000000000092' } } });
  await prisma.employe.deleteMany({ where: { idUnique: { startsWith: 'zz-test-duty' } } });
  await prisma.$disconnect();
});

test('prise puis fin au même instant : la fin ferme le service précédent, la nouvelle prise reste ouverte', async () => {
  const d = '900000000000000921', t0 = min(120), t = min(60);
  await recevoirDuty(duty(d, 'in', t0));
  await recevoirDuty(duty(d, 'in', t));
  await recevoirDuty(duty(d, 'out', t));
  const [s1, s2] = await lignes(d);
  assert.equal(s1!.fin?.toISOString(), t); assert.equal(s1!.finSource, 'bot'); assert.equal(s1!.anomalie, '');
  assert.equal(s2!.debut.toISOString(), t); assert.equal(s2!.fin, null);
});

test('fin puis prise au même instant, et ordre normal : inchangés', async () => {
  const d = '900000000000000922', t0 = min(120), t = min(60);
  await recevoirDuty(duty(d, 'in', t0));
  await recevoirDuty(duty(d, 'out', t));
  await recevoirDuty(duty(d, 'in', t));
  const [s1, s2] = await lignes(d);
  assert.equal(s1!.fin?.toISOString(), t); assert.equal(s1!.anomalie, '');
  assert.equal(s2!.fin, null);
  const n = '900000000000000923';
  await recevoirDuty(duty(n, 'in', min(50)));
  await recevoirDuty(duty(n, 'out', min(20)));
  const [s] = await lignes(n);
  assert.equal(s!.finSource, 'bot'); assert.equal(s!.anomalie, '');
});

test('une fiche inactive reliée à l’ID Discord n’est pas créditée des heures de service', async () => {
  const d = '900000000000000924';
  await prisma.employe.create({ data: { idUnique: 'zz-test-duty', idUniqueNormalise: 'zz-test-duty', prenom: 'Test', nom: 'duty', gradeCle: 'zz-test', statut: 'inactif', discordId: d, dateArrivee: new Date('2026-01-05T00:00:00Z') } });
  await recevoirDuty(duty(d, 'in', min(30)));
  const [s] = await lignes(d);
  assert.equal(s!.employeId, null);
});

test('rattachement par le seul nom en jeu : noté une fois dans l’historique de la fiche', async () => {
  const d = '900000000000000928';
  const f = await prisma.employe.create({ data: { idUnique: 'zz-test-duty-nom', idUniqueNormalise: 'zz-test-duty-nom', prenom: 'zz-test', nom: 'parnom', gradeCle: 'zz-test', dateArrivee: new Date('2026-01-05T00:00:00Z') } });
  const parNom = (direction: 'in' | 'out', t: string) => ({ ...duty(d, direction, t) as object, payload: { playerDiscord: d, playerName: 'zz-test parnom', logTimestamp: t, parsed: { direction } } }) as never;
  await recevoirDuty(parNom('in', min(90)));
  await recevoirDuty(parNom('out', min(60)));
  await recevoirDuty(parNom('in', min(30)));
  assert.equal((await lignes(d))[0]!.employeId, f.id);
  const h = await prisma.historiqueEmploye.findMany({ where: { employeId: f.id } });
  assert.equal(h.length, 1); assert.match(h[0]!.texte, /seul nom en jeu.*900000000000000928/);
  await prisma.historiqueEmploye.deleteMany({ where: { employeId: f.id } });
});

test('semaine verrouillée : ni la fin ni la nouvelle prise du bot n’écrivent dans son service', async () => {
  // un lundi lointain dans le passé, pour ne figer aucune semaine réelle
  const semaine = new Date('2021-03-01T00:00:00Z');
  await prisma.declarationDot.create({ data: { semaine, statut: 'validee', resume: {}, salaries: [], ecritures: [] } });
  try {
    const d = '900000000000000929', prise = '2021-03-07T22:00:00.000Z', fin = '2021-03-08T01:00:00.000Z';   // dimanche 23 h → lundi 2 h (Paris)
    const creer = () => prisma.service.create({ data: { serviceId: `zz-test-${d}`, employeNom: 'zz-test', discordId: d, debut: new Date(prise) } });
    await creer();
    await recevoirDuty(duty(d, 'out', fin));
    let s = await lignes(d);
    assert.equal(s.length, 1); assert.equal(s[0]!.fin, null);
    await recevoirDuty(duty(d, 'in', '2021-03-08T09:00:00.000Z'));
    s = await lignes(d);
    assert.equal(s.length, 2); assert.equal(s[0]!.fin, null); assert.equal(s[0]!.anomalie, ''); assert.equal(s[1]!.fin, null);
  } finally {
    await prisma.declarationDot.delete({ where: { semaine } });
  }
});

test('la vraie fin remplace une fin saisie à la main : plus tôt, ou une heure après au plus', async () => {
  const manuel = async (discordId: string, debut: number, finManuelle: number) => {
    await prisma.service.create({ data: { serviceId: `zz-test-${discordId}`, employeNom: 'zz-test', discordId, debut: new Date(min(debut)), fin: new Date(min(finManuelle)), finSource: 'manuel' } });
  };
  for (const [d, finManuelle, reelle] of [['900000000000000925', 60, 50], ['900000000000000926', 60, 300]] as const) {
    await manuel(d, 600, finManuelle);
    const t = min(reelle);
    await recevoirDuty(duty(d, 'out', t));
    const s = await lignes(d);
    assert.equal(s.length, 1); assert.equal(s[0]!.fin?.toISOString(), t); assert.equal(s[0]!.finSource, 'bot'); assert.equal(s[0]!.anomalie, '');
  }
  // bien plus tard : fin d'un service suivant dont la prise manque, l'ancien n'est pas allongé
  const d = '900000000000000927';
  await manuel(d, 1500, 1200);
  await recevoirDuty(duty(d, 'out', min(10)));
  const [ancien, orpheline] = await lignes(d);
  assert.equal(ancien!.finSource, 'manuel'); assert.equal(orpheline!.anomalie, 'fin_sans_debut');
});
