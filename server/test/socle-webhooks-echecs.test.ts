// SOCLE — échecs de webhook soldés (base réelle, serveur éphémère) : un log qui aboutit solde ses essais précédents,
// envoyés avec un autre sentAt ; jamais ceux d'un autre log, ni d'un événement sans identité. Lignes « zz-test » retirées.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { config } from '../src/socle/config.js';
import { prisma } from '../src/socle/db.js';
import { chiffrer } from '../src/socle/webhooks-cle.js';
import { webhooks } from '../src/socle/routes/webhooks.js';
import { entreprise } from '../src/entreprise/index.js';

const TYPE = 'zz-test.echecs', CLE = crypto.randomBytes(32).toString('hex');
let panne = true;
const app = express(); app.use(webhooks);
const srv = app.listen(0);

after(async () => {
  srv.close();
  delete entreprise.webhooks![TYPE];
  await prisma.webhookRecu.deleteMany({ where: { type: TYPE } });
  await prisma.abonnementWebhook.deleteMany({ where: { type: TYPE } });
  await prisma.$disconnect();
});

let rang = 0;
const envoi = async (payload: object) => {
  const corps = JSON.stringify({ guildId: config.discord.guildId || '1', eventType: TYPE, sentAt: new Date(Date.now() - rang++ * 1000).toISOString(), payload });
  const signature = crypto.createHmac('sha256', CLE).update(corps).digest('hex');
  return (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/webhooks/bot`, { method: 'POST', headers: { 'x-signature-256': signature }, body: corps })).status;
};
const echecs = () => prisma.webhookRecu.count({ where: { type: TYPE, traite: false } });

test('un succès solde les échecs du même log, et eux seuls', async () => {
  const c = chiffrer(CLE, TYPE);
  await prisma.abonnementWebhook.create({ data: { type: TYPE, cleChiffree: c.chiffre, cleNonce: c.nonce, cleEmpreinte: c.empreinte } });
  entreprise.webhooks![TYPE] = { libelle: 'test', description: 'test', traiter: async () => { if (panne) throw new Error('panne'); } };
  const log = { messageId: '990000000000000009', embedIndex: 0 };
  for (const p of [log, log, { ...log, embedIndex: 1 }, {}]) assert.equal(await envoi(p), 500);
  assert.equal(await echecs(), 4);
  panne = false;
  assert.equal(await envoi({}), 200);
  assert.equal(await echecs(), 4, 'sans identité de log, rien n’est soldé');
  assert.equal(await envoi(log), 200);
  assert.equal(await echecs(), 2, 'l’autre embed et l’événement sans identité restent');
});
