// ENTREPRISE — document d'une facture dessiné par le serveur (facture-image.ts), et son envoi à chaque réponse du client (facture.ts,
// boutique.ts). Base réelle et faux bot, lignes de test retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { appelBot, botDiscordConfigure, ErreurDiscord, type ImageJointe } from '../src/socle/discord.js';
import { confirmerLecture } from '../src/entreprise/boutique.js';
import { imageDocument } from '../src/entreprise/facture-image.js';
import { documentsNonRecus, envoyerLienSignature, posterAvecDocument, signerFacture } from '../src/entreprise/facture.js';

const CLIENT = { id: '900000000000000941', pseudo: 'zz-test-client' }, SALON = '900000000000000202';   // salon du faux bot
const sansBot = !botDiscordConfigure() && 'bot Discord non configuré';
after(async () => {
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test image' } } });
  await prisma.commande.deleteMany({ where: { discordId: CLIENT.id } });
  await prisma.salonClient.deleteMany({ where: { discordId: CLIENT.id } });
  await prisma.$disconnect();
});
const creer = (plus: object = {}) => prisma.facture.create({ data: { source: 'manuel', numeroFacture: 'zz-img', clientNom: 'zz-test image', sousTotal: 900, total: 900, statutPaiement: 'EN_ATTENTE', details: { articles: [{ name: 'Accueil', quantity: 1, unitPrice: 900 }] }, ...plus } });
type Message = { content: string; attachments: { filename: string }[] };
const messages = async () => await appelBot('GET', `/channels/${SALON}/messages?limit=100`) as Message[];
const attendre = async (motif: RegExp) => {
  for (let i = 0; i < 40; i++) { const m = (await messages()).find(x => motif.test(x.content)); if (m) return m; await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`message absent : ${motif}`);
};

test('image : 600 px (340 sur téléphone) en double définition, plus haute quand un nom long passe à la ligne', async () => {
  const f = await creer();
  const taille = async (g: typeof f, etroit = false) => { const m = await sharp(await imageDocument(g, etroit)).metadata(); assert.equal(m.format, 'png'); return m; };
  const court = await taille(f);
  assert.deepEqual([court.width, (await taille(f, true)).width], [1200, 680]);
  const long = await taille({ ...f, details: { articles: [{ name: 'Location d’un véhicule avec chauffeur pour la soirée du gala annuel', quantity: 1, unitPrice: 900 }] } });
  assert.ok(long.height > court.height, 'texte coupé en lignes, donc mesuré avec la police du site');
});

test('image : une saisie piégée (balises, caractères interdits, détail illisible) ne fait pas échouer le dessin', async () => {
  const f = await creer();
  for (const nom of ['</text><script>&amp;"\'', 'a\u0000b\u0001\ud800', '🎉', '', 'x'.repeat(400)]) {
    await imageDocument({ ...f, clientNom: nom, rib: nom, numeroFacture: nom, details: { articles: [{ name: nom, quantity: 'abc', unitPrice: null }, null] } });
  }
  await imageDocument({ ...f, details: null, statutPaiement: 'INCONNU' });
});

test('envoi sans surveillance : le bot ne peut pas joindre de fichier, le message part sans l’image ; une autre erreur remonte', async () => {
  const f = await creer();
  const recus: boolean[] = [];
  await posterAvecDocument(f, async (image?: ImageJointe) => { recus.push(!!image); if (image) throw new ErreurDiscord(403, 'interdit'); });
  assert.deepEqual(recus, [true, false]);
  const probleme = async () => (await prisma.facture.findUniqueOrThrow({ where: { id: f.id } })).envoiProbleme;
  assert.equal(await probleme(), 'Image non reçue par le client. interdit');
  assert.ok((await documentsNonRecus(['facture'])).nombre >= 1, 'signalé à l’Accueil');
  assert.equal((await documentsNonRecus([])).nombre, 0, 'rien pour qui ne gère pas les factures');
  await posterAvecDocument(f, async () => {});
  assert.equal(await probleme(), null, 'un envoi réussi efface l’alerte');
  await assert.rejects(posterAvecDocument(f, async () => { throw new ErreurDiscord(404, 'salon supprimé'); }), /supprimé/);
  assert.equal(await probleme(), 'Message non reçu par le client. salon supprimé');
});

test('réponse du client : l’image part dans son salon, à l’accord d’un devis comme à la confirmation de lecture', { skip: sansBot }, async () => {
  await prisma.salonClient.create({ data: { discordId: CLIENT.id, salonId: SALON } });
  const lien = (jeton: string) => ({ signatureJeton: jeton.repeat(48), signatureExpireLe: new Date(Date.now() + 3600e3) });
  // devis au nom seul : le salon connu de la personne qui répond
  await creer({ nature: 'devis', numeroFacture: 'zz-img-devis', ...lien('d') });
  await signerFacture('d'.repeat(48), CLIENT);
  assert.equal((await attendre(/zz-img-devis.*bon pour accord/)).attachments[0].filename, 'facture-zz-img-devis.png', 'l’image est celle de la facture créée');
  await creer({ numeroFacture: 'zz-img-lue', ...lien('e') });
  await signerFacture('e'.repeat(48), CLIENT);
  assert.equal((await attendre(/zz-img-lue lue/)).attachments.length, 1);
});

test('salon saisi à la main : gardé avec le devis, la réponse du client y arrive ; sans aucun salon, l’alerte le dit', { skip: sansBot }, async () => {
  const autre = { id: '900000000000000942', pseudo: 'zz-test-inconnu' };   // aucun salon client
  const d = await creer({ nature: 'devis', numeroFacture: 'zz-img-saisi' });
  await envoyerLienSignature(d.id, SALON);
  const lu = await prisma.facture.findUniqueOrThrow({ where: { id: d.id } });
  assert.equal(lu.salonDiscordId, SALON);
  await signerFacture(lu.signatureJeton!, autre);
  assert.equal((await attendre(/zz-img-saisi.*bon pour accord/)).attachments.length, 1);
  const sans = await creer({ signatureJeton: 'f'.repeat(48), signatureExpireLe: new Date(Date.now() + 3600e3) });
  await signerFacture('f'.repeat(48), autre);
  assert.match((await prisma.facture.findUniqueOrThrow({ where: { id: sans.id } })).envoiProbleme!, /Aucun salon/);
});

test('« Mes commandes » : confirmer deux fois n’envoie qu’une image', { skip: sansBot }, async () => {
  const c = await prisma.commande.create({ data: { discordId: CLIENT.id, pseudoDiscord: CLIENT.pseudo, nom: 'zz-test image', reception: 'retrait', lignes: [], sousTotal: 900, livraison: 0, total: 900, journal: [] } });
  const f = await creer({ source: 'boutique', numeroFacture: 'zz-img-cmd', commandeId: c.id });
  await Promise.all([confirmerLecture(f.id, CLIENT), confirmerLecture(f.id, CLIENT)]);
  assert.equal((await attendre(/zz-img-cmd lue/)).attachments.length, 1);
  await new Promise(r => setTimeout(r, 500));
  assert.equal((await messages()).filter(m => /zz-img-cmd lue/.test(m.content)).length, 1);
});
