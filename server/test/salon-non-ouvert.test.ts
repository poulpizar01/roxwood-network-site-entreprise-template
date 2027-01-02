// ENTREPRISE — salon d'un dossier qui ne s'ouvre pas (salon-dossier.ts) : la raison est gardée, l'Accueil le signale, et
// « Créer le salon » l'efface une fois la cause corrigée. Base réelle et faux bot ; lignes de test retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { entreprise } from '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { appelBot, botDiscordConfigure, ErreurDiscord } from '../src/socle/discord.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { chargerReglages, definirReglage, reglage } from '../src/socle/reglages.js';
import { creerSalonPourDemande } from '../src/entreprise/demandes.js';
import { demandesSansSalon } from '../src/entreprise/salon-discord.js';
import { creerSalonDossier, raisonSansSalon, tenterSalon } from '../src/entreprise/salon-dossier.js';

const PERSONNE = '900000000000000941', CATEGORIE = '900000000000000101', CLE = 'demandes_categorie_discord', REGLAGE = `site.${CLE}`;
const sauf = { skip: !botDiscordConfigure() && 'bot Discord non configuré' };
declarerParametres(entreprise.parametres);
await chargerReglages();
const avant = reglage(REGLAGE);
const CLE_ROLE = 'site.demandes_role_contact', ROLE = '900000000000000002', roleAvant = reglage(CLE_ROLE);
after(async () => {
  await definirReglage(REGLAGE, avant ?? '');
  await definirReglage(CLE_ROLE, roleAvant);
  await prisma.demande.deleteMany({ where: { discordId: PERSONNE } });
  await prisma.salonClient.deleteMany({ where: { discordId: PERSONNE } });
  await prisma.$disconnect();
});

test('raison selon la cause', sauf, async () => {
  await definirReglage(REGLAGE, '');
  assert.match(raisonSansSalon(CLE), /pas réglée/);
  await definirReglage(REGLAGE, CATEGORIE);
  assert.match(raisonSansSalon(CLE), /n’existe plus/);
  assert.match(raisonSansSalon(CLE, new ErreurDiscord(403, 'x')), /droits/);
  assert.equal(raisonSansSalon(CLE, new ErreurDiscord(0, 'Discord ne répond pas.')), 'Discord ne répond pas.');
  assert.doesNotMatch(raisonSansSalon(CLE, new Error('secret interne')), /secret/);
});

test('demande : raison gardée et signalée, puis salon créé avec un message qui mentionne la personne', sauf, async () => {
  await definirReglage(REGLAGE, '');
  const { id } = await prisma.demande.create({ data: { type: 'contact', nom: 'zz-test', discordId: PERSONNE, pseudoDiscord: 'zz-test' } });
  const nombre = (await demandesSansSalon()).nombre;
  await assert.rejects(creerSalonPourDemande(id), /pas réglée/);
  assert.match((await prisma.demande.findUniqueOrThrow({ where: { id } })).salonProbleme ?? '', /pas réglée/);
  assert.equal((await demandesSansSalon()).nombre, nombre + 1);

  await definirReglage(REGLAGE, CATEGORIE);
  await definirReglage(CLE_ROLE, ROLE);
  const salon = await creerSalonPourDemande(id);
  const d = await prisma.demande.findUniqueOrThrow({ where: { id } });
  assert.deepEqual([d.salonDiscordId, d.salonProbleme], [salon, null]);
  assert.equal((await demandesSansSalon()).nombre, nombre);
  const messages = await appelBot('GET', `/channels/${salon}/messages`) as { content: string; embeds?: { title: string }[] }[];
  const accueil = messages.find(m => m.content.startsWith(`<@${PERSONNE}>`));
  assert.ok(accueil?.content.endsWith(`<@&${ROLE}>`), 'le rôle réglé est mentionné');
  assert.match(accueil?.embeds?.[0].title ?? '', /^Message de contact — DEM-/);
});

test('catégorie pleine : refus en clair, sans salon de plus', sauf, async () => {
  const pleine = '900000000000000102';
  await definirReglage(REGLAGE, pleine);
  for (let n = 0; n < 50; n++) await appelBot('POST', '/guilds/1/channels', { name: `zz-${n}`, type: 0, parent_id: pleine });
  const r = await tenterSalon(CLE, () => creerSalonDossier(CLE, 'zz-de-trop', PERSONNE));
  assert.equal(r.salon, null);
  assert.match(r.probleme ?? '', /pleine/);
});
