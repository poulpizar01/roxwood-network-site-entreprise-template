// SOCLE — limites de requêtes (src/socle/limites.ts) : des visiteurs qui partagent une adresse IP ne se bloquent pas entre
// eux dès qu'on sait qui ils sont, et un faux cookie ne donne pas un compteur neuf.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { limiter, parCompte } from '../src/socle/limites.js';
import { valeurCookieIdentite } from '../src/socle/routes/discord-leger.js';

async function avec(garde: express.RequestHandler, essai: (appel: (cookie?: string, statut?: number) => Promise<number>) => Promise<void>) {
  const app = express();
  app.post('/', garde, (req, res) => { res.status(Number(req.headers['x-statut'] ?? 200)).end(); });
  const serveur = app.listen(0);
  await new Promise(ok => serveur.once('listening', ok));
  const url = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/`;
  try { await essai(async (cookie, statut = 200) => (await fetch(url, { method: 'POST', headers: { 'x-statut': String(statut), ...(cookie && { cookie }) } })).status); }
  finally { serveur.close(); }
}
const cookie = (n: number) => `discord_leger=${encodeURIComponent(valeurCookieIdentite(`90000000000000${1000 + n}`, 'essai'))}`;

test('même adresse IP : chaque Discord vérifié a son propre compteur', async () => {
  await avec(limiter(10, 2, 'stop', parCompte), async appel => {
    for (let n = 0; n < 5; n++) assert.equal(await appel(cookie(n)), 200);
    assert.equal(await appel(cookie(0)), 200);
    assert.equal(await appel(cookie(0)), 429, 'au-delà de sa propre limite');
  });
});

test('cookie falsifié : compté par adresse IP', async () => {
  await avec(limiter(10, 2, 'stop', parCompte), async appel => {
    const faux = (n: number) => `discord_leger=90000000000000${1000 + n}.${Date.now() + 60_000}.essai.0000`;
    assert.deepEqual([await appel(faux(1)), await appel(faux(2)), await appel(faux(3))], [200, 200, 429]);
  });
});

test('échecs seuls : une réussite ne compte pas', async () => {
  await avec(limiter(10, 2, 'stop', parCompte, undefined, true), async appel => {
    for (let n = 0; n < 5; n++) assert.equal(await appel(), 200);
    assert.deepEqual([await appel(undefined, 404), await appel(undefined, 404), await appel(undefined, 404)], [404, 404, 429]);
  });
});
