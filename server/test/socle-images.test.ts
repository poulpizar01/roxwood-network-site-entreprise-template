// SOCLE — purge des envois d'images inachevés (base réelle) : une lecture en échec ne fait pas perdre la trace du fichier.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '../src/socle/db.js';
import { purgerEnvoisInacheves } from '../src/socle/images.js';

const cle = `zz-test/${crypto.randomBytes(16).toString('hex')}.webp`;

after(async () => {
  await prisma.imageEnvoiInacheve.deleteMany({ where: { cle } });
  await prisma.$disconnect();
});

test('une erreur de base pendant la vérification garde la ligne de suivi, repoussée d’une heure', async t => {
  await prisma.imageEnvoiInacheve.create({ data: { cle, cleMini: cle.replace('.webp', '-m.webp'), local: true, reessayerLe: new Date(0) } });
  const lire = prisma.$queryRaw;
  prisma.$queryRaw = (() => Promise.reject(new Error('coupure simulée'))) as typeof lire;
  t.mock.method(console, 'error', () => {});
  try { await purgerEnvoisInacheves(); } finally { prisma.$queryRaw = lire; }
  const ligne = await prisma.imageEnvoiInacheve.findUnique({ where: { cle } });
  assert.ok(ligne && ligne.reessayerLe > new Date());
});
