// ENTREPRISE — recrutement par le bot : un refus rejoué après un « en attente » tient face à une acceptation plus ancienne
// livrée en retard (pas de fiche pour un refusé). Base réelle, lignes « zz-test » retirées.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { recevoirCandidature } from '../src/entreprise/rh.js';

const TICKET = 'zz-test-recrutement-bot';
const evt = (status: string, minutes: number) => ({ guildId: '', eventType: 'recruitment.updated', sentAt: new Date(Date.now() - minutes * 60_000).toISOString(), payload: { ticketId: TICKET, candidateId: '900000000000000931', status, answers: [] } });

after(async () => { await prisma.arriveeBot.deleteMany({ where: { ticketId: TICKET } }); });

test('refus après « en attente » : consigné, puis une acceptation plus ancienne en retard est sans effet', async () => {
  await recevoirCandidature(evt('PENDING', 30));
  await recevoirCandidature(evt('REJECTED', 10));
  let a = await prisma.arriveeBot.findUnique({ where: { ticketId: TICKET } });
  assert.equal(a?.resultat, 'ecartee');
  assert.equal(a?.motif, 'Candidature refusée dans Discord.');
  await recevoirCandidature(evt('ACCEPTED', 20));   // acceptation en échec rejouée : plus ancienne que le refus
  a = await prisma.arriveeBot.findUnique({ where: { ticketId: TICKET } });
  assert.equal(a?.resultat, 'ecartee');
  assert.equal(a?.employeId, null);
});

test('deux livraisons simultanées du même ticket : une seule ligne, pas d’erreur', async () => {
  await prisma.arriveeBot.deleteMany({ where: { ticketId: TICKET } });
  await Promise.all([recevoirCandidature(evt('PENDING', 5)), recevoirCandidature(evt('PENDING', 5))]);
  assert.equal(await prisma.arriveeBot.count({ where: { ticketId: TICKET } }), 1);
});
