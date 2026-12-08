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
