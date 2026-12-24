// ENTREPRISE — module « stock », de bout en bout : les vrais logs anonymisés, signés et envoyés en HTTP comme le fait le bot
// (un à la fois, renvoyés jusqu'à acceptation, corps et signature refaits à chaque essai), avec panne de base, réponse perdue,
// désordre et log perdu. Salons 7998…, numéros « zz-bot-… », retirés à la fin ; l'abonnement d'origine est rétabli.
import nodeTest, { after, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { moduleActif } from '../src/socle/site.js';
import '../src/entreprise/index.js';
import type { Compte } from '../src/generated/prisma/client.js';
import { config } from '../src/socle/config.js';
import { prisma } from '../src/socle/db.js';
import { chiffrer } from '../src/socle/webhooks-cle.js';
import { webhooks } from '../src/socle/routes/webhooks.js';
import { etatStock, reglerCoffre } from '../src/entreprise/stock.js';
import { normaliserObjet } from '../src/entreprise/stock-reception.js';

const test = moduleActif('stock') ? nodeTest : nodeTest.skip, TYPE = 'monitoring.storage', secret = crypto.randomBytes(32).toString('hex');
const admin = { id: 0, discordId: 'zz-bot', pseudo: 'zz', nom: 'Zz', proprietaire: true, statut: 'valide', gradeCle: null } as unknown as Compte;
const debut = new Date(), empreintes: string[] = [];
let serveur: Server, url = '', avant: Awaited<ReturnType<typeof prisma.abonnementWebhook.findUnique>>;

async function nettoyer() {
  const ids = (await prisma.coffreStock.findMany({ where: { OR: [{ salonId: { startsWith: '7998' } }, { numero: { startsWith: 'zz-bot-' } }] } })).map(k => k.id);
  await prisma.mouvementStock.deleteMany({ where: { coffreId: { in: ids } } });
  await prisma.coffreStock.deleteMany({ where: { id: { in: ids } } });
  await prisma.objetStock.deleteMany({ where: { mouvements: { none: {} }, creeLe: { gte: debut } } });
  await prisma.webhookRecu.deleteMany({ where: { empreinte: { in: empreintes } } });
}
before(async () => {
  await nettoyer();
  avant = await prisma.abonnementWebhook.findUnique({ where: { type: TYPE } });
  const c = chiffrer(secret, TYPE), cle = { cleChiffree: c.chiffre, cleNonce: c.nonce, cleEmpreinte: c.empreinte };
  await prisma.abonnementWebhook.upsert({ where: { type: TYPE }, create: { type: TYPE, ...cle }, update: cle });
  serveur = express().use(webhooks).listen(0); await new Promise(ok => serveur.once('listening', ok));
  url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/webhooks/bot`;
});
after(async () => {
  serveur.close(); await nettoyer();
  if (avant) await prisma.abonnementWebhook.update({ where: { type: TYPE }, data: avant }); else await prisma.abonnementWebhook.deleteMany({ where: { type: TYPE } });
  await prisma.$disconnect();
});

// ---- le bot : chaque essai refait sentAt, donc le corps et la signature ----
type Payload = Record<string, unknown>;
let essai = 0;
async function poster(payload: Payload, cle = secret): Promise<number> {
  const corps = JSON.stringify({ guildId: config.discord.guildId || 'x', eventType: TYPE, sentAt: new Date(Date.now() - ++essai).toISOString(), payload });
  empreintes.push(crypto.createHash('sha256').update(corps).digest('hex'));
  return (await fetch(url, { method: 'POST', body: corps, headers: { 'content-type': 'application/json', 'x-signature-256': crypto.createHmac('sha256', cle).update(corps).digest('hex') } })).status;
}
const T0 = Date.now() - 3 * 3600_000, suites = new Map<string, number>();
let rang = 0;
type Attendu = { etat: string; coffre: { type: string; numero?: string | null; position?: string | null } | null; objet: { nom: string } | null; sens: string | null; quantite: number | null };
const { logs } = JSON.parse(readFileSync(new URL('./donnees/logs-coffres.json', import.meta.url), 'utf8')) as { logs: { cas: string; message: { description: string }; attendu: Attendu }[] };
// chaque log devient celui d'un coffre d'essai ; quand : son heure, dans l'ordre des logs
function enMessage(l: typeof logs[number]): Payload {
  const quand = T0 + ++rang * 60_000, messageId = String(((BigInt(quand) - 1420070400000n) << 22n) + BigInt(rang)), c = l.attendu.coffre;
  const coffre = c && (c.type === 'entreprise' ? { type: 'entreprise', numero: 'zz-bot-1', position: null } : { type: 'supplementaire' });
  const cle = c?.type ?? '', suite = c ? (suites.get(cle) ?? 0) + 1 : null; if (suite) suites.set(cle, suite);
  return { description: l.message.description, messageId, embedIndex: 0, mouvement: { version: 1, ...l.attendu, coffre, salonId: '799800000000000001', date: new Date(quand).toISOString(), dateSource: 'log', messageId, embedIndex: 0, suite } };
}
const mouvementDe = (p: Payload) => p.mouvement as Attendu;
const attendu = (l: Payload[]) => {
  const r: Record<string, number> = {};
  for (const m of l.map(mouvementDe)) if (m.etat === 'reconnu') { const k = `${m.coffre!.type} ${normaliserObjet(m.objet!.nom)}`; r[k] = (r[k] ?? 0) + (m.sens === 'entree' ? 1 : -1) * m.quantite!; }
  return r;
};
async function surLeSite() {
  const k = await prisma.coffreStock.findMany({ where: { OR: [{ salonId: '799800000000000001' }, { numero: 'zz-bot-1' }] } });
  for (const x of k) if (!x.nom) await reglerCoffre(admin, x.id, { nom: `zz bot ${x.id}`, grades: null });
  const type = new Map(k.map(x => [x.id, x.numero ? 'entreprise' : 'supplementaire'])), e = await etatStock(admin);
  const cles = new Map((await prisma.objetStock.findMany()).map(o => [o.id, o.cleNom]));   // un objet a pu être renommé dans la base d'essai
  return {
    quantites: Object.fromEntries(e.objets.flatMap(o => o.coffres.filter(c => type.has(c.id)).map(c => [`${type.get(c.id)} ${cles.get(o.id)}`, c.dep - c.ret]))),
    lignes: await prisma.mouvementStock.count({ where: { coffreId: { in: [...type.keys()] } } }), trous: await prisma.trouStock.findMany({ where: { coffreId: { in: [...type.keys()] } } }),
  };
}

test('mauvaise clé : refusé, rien n’est écrit', async () => {
  const p = enMessage(logs.find(l => l.attendu.etat === 'reconnu')!); suites.clear();
  assert.equal(await poster(p, crypto.randomBytes(32).toString('hex')), 401);
  assert.equal((await surLeSite()).lignes, 0);
});
test('tous les vrais logs, à travers une panne, des réponses perdues et du désordre : quantités exactes, aucun trou', async () => {
  const envoi = [...logs, ...logs, ...logs].map(enMessage);
  let refus = 0;
  for (const [i, p] of envoi.entries()) {
    if (i % 5 === 2) {   // la base tombe pendant ce log : le site refuse, le bot garde le log et le renvoie
      const base = prisma as unknown as { $transaction: unknown }, vraie = base.$transaction, silence = mock.method(console, 'error', () => {});
      base.$transaction = () => Promise.reject(new Error('base injoignable'));
      try { if (await poster(p) === 500) refus++; } finally { base.$transaction = vraie; silence.mock.restore(); }
    }
    assert.equal(await poster(p), 200);
    if (i % 4 === 1) assert.equal(await poster(p), 200);   // réponse perdue en route : le bot renvoie un log déjà rangé
  }
  assert.equal(refus, envoi.filter((p, i) => i % 5 === 2 && mouvementDe(p).etat !== 'armurerie').length, 'chaque panne a été vue par le bot');
  for (const p of [...envoi].reverse()) assert.equal(await poster(p), 200);   // tout rejoué, à l'envers
  const s = await surLeSite();
  assert.deepEqual(s.quantites, attendu(envoi));
  assert.equal(s.lignes, envoi.filter(p => mouvementDe(p).coffre).length);
  assert.equal(s.trous.filter(t => t.cause === 'manquant').length, 0);
  assert.equal(s.trous.filter(t => t.cause === 'incompris').length, envoi.filter(p => mouvementDe(p).coffre && mouvementDe(p).etat === 'inconnu').length);
});
test('un log perdu se voit, et se referme s’il finit par arriver', async () => {
  const l = logs.find(x => x.attendu.etat === 'reconnu')!, perdu = enMessage(l), suivant = enMessage(l), manquants = async () => (await surLeSite()).trous.filter(t => t.cause === 'manquant').length;
  assert.equal(await poster(suivant), 200); assert.equal(await manquants(), 1);
  assert.equal(await poster(perdu), 200); assert.equal(await manquants(), 0);
});
