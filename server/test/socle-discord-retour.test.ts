// SOCLE — une seule adresse de retour Discord par site : /auth/discord/callback reçoit la connexion à la gestion et la
// vérification légère des pages publiques. Le parcours se reconnaît à son state, gardé dans le cookie discord_leger_state :
// sans ce cookie, ou avec un autre state, le retour reste celui de la connexion (qui revérifie son propre state en session).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu
import { estRetourVerification, lireRetour } from '../src/socle/routes/discord-leger.js';

const retour = (state: unknown, cookie?: string) => ({ query: { state }, headers: { cookie } }) as unknown as Request;

test('retour Discord : la vérification légère est reconnue à son state, rien d’autre', () => {
  assert.equal(estRetourVerification(retour('abc123', 'site.sid=x; discord_leger_state=abc123')), true);
  assert.equal(estRetourVerification(retour('abc123', 'discord_leger_state=autre')), false, 'autre state : connexion');
  assert.equal(estRetourVerification(retour('abc123')), false, 'sans cookie : connexion');
  assert.equal(estRetourVerification(retour('', 'discord_leger_state=')), false, 'state vide');
  assert.equal(estRetourVerification(retour(['abc123'], 'discord_leger_state=abc123')), false, 'state en tableau');
});

test('page de retour : un chemin du site de 600 caractères au plus, jamais une autre origine', () => {
  const long = '/?service=' + 'a'.repeat(592);   // 601 caractères après la barre : un de trop
  assert.equal(lireRetour(long.slice(0, -1)), long.slice(0, -1));
  assert.equal(lireRetour(long), '/');
  assert.equal(lireRetour('/?service=Vidange%20d%27huile%20%28moto%29'), '/?service=Vidange%20d%27huile%20%28moto%29');
  for (const refuse of ['//hote', '/\\hote', 'https://hote', "/?service=d'huile"]) assert.equal(lireRetour(refuse), '/', refuse);
});
