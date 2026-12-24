// ENTREPRISE — salon d'un client (salon-dossier.ts) : avant d'en créer un, le site reprend celui de son groupe s'il y a été ajouté
// en personne. Règle pure, puis parcours complet avec le faux bot. Base réelle, lignes de test retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { entreprise } from '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { appelBot, botDiscordConfigure } from '../src/socle/discord.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { chargerReglages, definirReglage, reglage } from '../src/socle/reglages.js';
import { salonClient, salonPartage } from '../src/entreprise/salon-dossier.js';

const ALICE = '900000000000000931', BOB = '900000000000000932', EMPLOYE = '900000000000000933';
after(async () => {
  await prisma.salonClient.deleteMany({ where: { discordId: { in: [ALICE, BOB, EMPLOYE] } } });
  await prisma.compte.deleteMany({ where: { discordId: EMPLOYE } });
  await prisma.$disconnect();
});

const salon = (id: string, ...acces: [string, number, string][]) => ({ id, permission_overwrites: acces.map(([qui, type, allow]) => ({ id: qui, type, allow, deny: '0' })) });

test('salon partagé : un seul salon client connu où la personne est ajoutée à son nom', () => {
  const connus = new Set(['1', '2']);
  assert.equal(salonPartage([salon('1', [BOB, 1, '3072']), salon('2', [ALICE, 1, '1024'])], connus, BOB), '1');
  assert.equal(salonPartage([salon('1', [BOB, 1, '1024']), salon('2', [BOB, 1, '1024'])], connus, BOB), null, 'plusieurs : on ne devine pas');
  assert.equal(salonPartage([salon('9', [BOB, 1, '1024'])], connus, BOB), null, 'salon inconnu du site');
  assert.equal(salonPartage([salon('1', [BOB, 0, '1024'])], connus, BOB), null, 'accès par un rôle');
  assert.equal(salonPartage([salon('1', [BOB, 1, '2048'])], connus, BOB), null, 'sans le droit de voir le salon');
  assert.equal(salonPartage([{ id: '1' }], connus, BOB), null);
});

test('client ajouté au salon d’un autre : ce salon est repris et retenu ; un employé a le sien', { skip: !botDiscordConfigure() && 'bot Discord non configuré' }, async () => {
  declarerParametres(entreprise.parametres);
  await chargerReglages();
  const cle = 'site.demandes_categorie_discord', avant = reglage(cle);
  try {
    await definirReglage(cle, '900000000000000101');
    // salon du groupe : créé pour Alice, Bob et l'employé ajoutés à la main sur Discord
    const groupe = await appelBot('POST', '/guilds/1/channels', { name: 'zz-test-groupe', type: 0, parent_id: '900000000000000101', permission_overwrites: [ALICE, BOB, EMPLOYE].map(id => ({ id, type: 1, allow: '1024', deny: '0' })) }) as { id: string };
    await prisma.salonClient.create({ data: { discordId: ALICE, salonId: groupe.id } });
    await prisma.compte.create({ data: { discordId: EMPLOYE, pseudo: 'zz-test-employe', statut: 'valide' } });
    assert.equal(await salonClient(BOB, 'zz-test-bob'), groupe.id);
    assert.equal((await prisma.salonClient.findUniqueOrThrow({ where: { discordId: BOB } })).salonId, groupe.id);
    const sien = await salonClient(EMPLOYE, 'zz-test-employe');
    assert.ok(sien && sien !== groupe.id);
  } finally { await definirReglage(cle, avant); }
});
