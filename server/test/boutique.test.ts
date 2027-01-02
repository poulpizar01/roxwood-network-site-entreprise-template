// Boutique (src/entreprise/boutique.ts) : le serveur ne croit que les identifiants et les quantités du panier ; prix,
// sous-total, frais de livraison et total sont recalculés depuis le catalogue. De l'argent du jeu : une erreur ici ne se voit
// pas à l'écran.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { valeurCookieIdentite } from '../src/socle/routes/discord-leger.js';
import { boutique as routes } from '../src/entreprise/routes/boutique.js';
import { creerCommandeDepuisDevis, detailsClient, calculerCommande, etapesClient, fraisLivraison, lignesModifiees, memeSaisie, encadreCommande, pseudoClient, reductionProportionnelle } from '../src/entreprise/boutique.js';

const CATALOGUE = [
  { id: 1, nom: 'Kit de réparation', prix: 450, poidsGrammes: 2500, enBoutique: true, disponible: true },
  { id: 2, nom: 'Bidon d’huile', prix: 120, enBoutique: true, disponible: false },
  { id: 3, nom: 'Main-d’œuvre', prix: 200, poidsGrammes: null, enBoutique: false, disponible: true },
  { id: 4, nom: 'Jeu de pneus', prix: 1800, enBoutique: true, disponible: true },
];
const R = { fraisLivraison: 150, livraisonOfferteDes: 2000 };

test('fraisLivraison : retrait gratuit, livraison payante sous le seuil, offerte à partir du seuil', () => {
  assert.equal(fraisLivraison(990, 'retrait', R), 0);
  assert.equal(fraisLivraison(990, 'livraison', R), 150);
  assert.equal(fraisLivraison(1999, 'livraison', R), 150);
  assert.equal(fraisLivraison(2000, 'livraison', R), 0);
  assert.equal(fraisLivraison(5000, 'livraison', { fraisLivraison: 150, livraisonOfferteDes: null }), 150);   // jamais offerte
  assert.equal(fraisLivraison(10, 'livraison', { fraisLivraison: 0, livraisonOfferteDes: null }), 0);   // toujours offerte
});

test('calculerCommande : prix et poids relus dans le catalogue et figés sur la ligne, frais ajoutés au total', () => {
  // un prix ou un poids envoyé par le panier est ignoré ; un article sans poids garde null
  const c = calculerCommande([{ id: 1, quantite: 2, prix: 1, poidsGrammes: 1 }, { id: 4, quantite: 1 }], CATALOGUE, 'livraison', R);
  assert.deepEqual(c.lignes, [{ articleId: 1, nom: 'Kit de réparation', prix: 450, poidsGrammes: 2500, quantite: 2 }, { articleId: 4, nom: 'Jeu de pneus', prix: 1800, poidsGrammes: null, quantite: 1 }]);
  assert.equal(c.sousTotal, 2700);
  assert.equal(c.livraison, 0);   // 2 700 $ ≥ 2 000 $ : offerte
  assert.equal(c.total, 2700);
  const petite = calculerCommande([{ id: 1, quantite: 1 }], CATALOGUE, 'livraison', R);
  assert.deepEqual([petite.sousTotal, petite.livraison, petite.total], [450, 150, 600]);
});

test('calculerCommande : refuse panier vide, article hors boutique, indisponible, quantité hors bornes ou en double', () => {
  assert.throws(() => calculerCommande([], CATALOGUE, 'retrait', R), /panier est vide/);
  assert.throws(() => calculerCommande('x', CATALOGUE, 'retrait', R), /panier est vide/);
  assert.throws(() => calculerCommande([{ id: 3, quantite: 1 }], CATALOGUE, 'retrait', R), /plus en vente/);
  assert.throws(() => calculerCommande([{ id: 99, quantite: 1 }], CATALOGUE, 'retrait', R), /plus en vente/);
  assert.throws(() => calculerCommande([{ id: 2, quantite: 1 }], CATALOGUE, 'retrait', R), /indisponible/);
  for (const quantite of [0, -1, 21, 1.5, 'deux']) assert.throws(() => calculerCommande([{ id: 1, quantite }], CATALOGUE, 'retrait', R), /Quantité/);
  assert.throws(() => calculerCommande([{ id: 1, quantite: 1 }, { id: 1, quantite: 2 }], CATALOGUE, 'retrait', R), /deux fois/);
});

test('lignesModifiees : une ligne commandée garde son prix et son poids figés, un ajout prend ceux du catalogue', () => {
  const actuelles = [{ articleId: 1, nom: 'Kit de réparation', prix: 400, poidsGrammes: 2000, quantite: 2 }];   // prix et poids d'avant un changement
  const l = lignesModifiees([{ articleId: 1, quantite: 5 }, { articleId: 3, quantite: 1 }], actuelles, CATALOGUE);
  assert.deepEqual(l, [{ articleId: 1, nom: 'Kit de réparation', prix: 400, poidsGrammes: 2000, quantite: 5 }, { articleId: 3, nom: 'Main-d’œuvre', prix: 200, poidsGrammes: null, quantite: 1 }]);
  // commande d'avant le poids : la ligne reste sans poids (aucun repris du catalogue)
  assert.deepEqual(lignesModifiees([{ articleId: 1, quantite: 3 }], [{ articleId: 1, nom: 'Kit de réparation', prix: 400, quantite: 2 }], CATALOGUE), [{ articleId: 1, nom: 'Kit de réparation', prix: 400, quantite: 3 }]);
  // une ligne déjà commandée reste modifiable même retirée du catalogue
  assert.deepEqual(lignesModifiees([{ articleId: 1, quantite: 1 }], actuelles, []), [{ ...actuelles[0], quantite: 1 }]);
});

test('lignesModifiees : refuse une commande vide, un article inconnu, une quantité hors bornes ou en double', () => {
  assert.throws(() => lignesModifiees([], [], CATALOGUE), /au moins un article/);
  assert.throws(() => lignesModifiees([{ articleId: 99, quantite: 1 }], [], CATALOGUE), /n’existe plus/);
  for (const quantite of [0, 10_000, 1.5]) assert.throws(() => lignesModifiees([{ articleId: 1, quantite }], [], CATALOGUE), /Quantité/);
  assert.throws(() => lignesModifiees([{ articleId: 1, quantite: 1 }, { articleId: 1, quantite: 1 }], [], CATALOGUE), /deux fois/);
});

test('lignesModifiees : une ligne libre se saisit et se modifie en entier, un article du catalogue non', () => {
  const [libre] = lignesModifiees([{ libre: true, nom: ' Jantes ', prix: 1200, poidsGrammes: 18000, quantite: 9999 }], [], CATALOGUE);
  assert.deepEqual(libre, { articleId: -1, nom: 'Jantes', prix: 1200, poidsGrammes: 18000, quantite: 9999 });
  const kit = { articleId: 1, nom: 'Kit', prix: 400, poidsGrammes: null, quantite: 1 };
  const l = lignesModifiees([{ articleId: 1, quantite: 2, prix: 1, nom: 'x' }, { articleId: -1, nom: 'Jantes noires', prix: 1100, poidsGrammes: null, quantite: 1 }, { libre: true, nom: 'Pose', prix: 0, quantite: 1 }], [kit, libre], CATALOGUE);
  assert.deepEqual(l.map(x => [x.articleId, x.nom, x.prix, x.poidsGrammes]), [[1, 'Kit', 400, null], [-1, 'Jantes noires', 1100, null], [-2, 'Pose', 0, null]]);
  // un identifiant négatif inventé n'ouvre pas une ligne libre
  assert.throws(() => lignesModifiees([{ articleId: -7, nom: 'x', prix: 1, quantite: 1 }], [], CATALOGUE), /n’existe plus/);
  for (const mauvaise of [{ nom: '', prix: 1 }, { nom: 'x', prix: -1 }, { nom: 'x', prix: 1.5 }, { nom: 'x', prix: '' }, { nom: 'x', prix: 1, poidsGrammes: -2 }]) {
    assert.throws(() => lignesModifiees([{ libre: true, quantite: 1, ...mauvaise }], [], CATALOGUE));
  }
  assert.throws(() => lignesModifiees(Array.from({ length: 51 }, () => ({ libre: true, nom: 'x', prix: 1, quantite: 1 })), [], CATALOGUE), /50 lignes/);
});

test('etapesClient : étapes datées sans nom d’employé ni texte brut du journal', () => {
  const j = [
    { le: 'a', texte: 'Passée par @client' }, { le: 'b', texte: 'Prise en charge par Jean Dupont' }, { le: 'c', texte: 'Prête · Jean Dupont' },
    { le: 'd', texte: 'Modifiée par Jean Dupont (total 10 $)' }, { le: 'e', texte: 'Rétablie par Marie' },
  ];
  assert.deepEqual(etapesClient(j), [{ etape: 'preparation', le: 'b' }, { etape: 'prete', le: 'c' }, { etape: 'retablie', le: 'e' }]);
  assert.ok(!JSON.stringify(etapesClient(j)).match(/Jean|Marie/));
  assert.deepEqual(etapesClient(null), []);
});

test('encadreCommande : montants utiles seulement, liste trop longue abrégée', () => {
  const c = { id: 7, discordId: '123456789012345678', nom: 'Alice', idUnique: '12', reception: 'retrait', precision: '', lignes: [{ quantite: 2, nom: 'Kit' }], sousTotal: 900, reduction: 0, livraison: 0, total: 900 };
  const noms = (e: ReturnType<typeof encadreCommande>) => e.fields.map(f => f.name);
  assert.equal(encadreCommande(c).description, '• 2 × Kit');
  assert.deepEqual(noms(encadreCommande(c)), ['Client', 'Discord', 'ID unique', 'Réception', 'Total']);
  assert.deepEqual(noms(encadreCommande({ ...c, reception: 'livraison', reduction: 100, livraison: 50, precision: 'Après 21 h' })).slice(4), ['Sous-total', 'Réduction', 'Frais de livraison', 'Total', 'Précisions']);
  const long = encadreCommande({ ...c, lignes: Array.from({ length: 50 }, (_, i) => ({ quantite: 1, nom: `${i} ${'x'.repeat(200)}` })) });
  assert.ok(long.description!.length <= 4096 && long.description!.endsWith('…'));
});

test('detailsClient : ni discordId ni clé interne dans les détails de facture renvoyés au client', () => {
  const r = detailsClient({ articles: [{ name: 'a' }], reception: 'retrait', commandeId: 4, discordId: '1', playerDiscord: '2' });
  assert.deepEqual(Object.keys(r).sort(), ['articles', 'commandeId', 'reception']);
  assert.deepEqual(detailsClient(null), { articles: undefined, reception: undefined, commandeId: undefined });
});

test('memeSaisie : un envoi rejoué est reconnu, un formulaire corrigé ne passe pas pour un double envoi', () => {
  const envoi = { nom: 'Jean ', idUnique: '', reception: 'retrait', precision: '', notes: '', lignes: [{ articleId: 1, quantite: 2 }, { libre: true, nom: 'Pose', prix: 50, quantite: 1 }] };
  const commande = { discordId: null, nom: 'Jean', idUnique: '', reception: 'retrait', precision: '', notes: '', lignes: lignesModifiees(envoi.lignes, [], CATALOGUE) };
  assert.equal(memeSaisie(commande, envoi, null), true);
  const [kit, pose] = envoi.lignes;
  for (const corrige of [{ nom: 'Jeanne' }, { reception: 'livraison' }, { notes: 'x' }, { lignes: [kit] }, { lignes: [{ ...kit, quantite: 20 }, pose] }, { lignes: [kit, { ...pose, prix: 500 }] }]) {
    assert.equal(memeSaisie(commande, { ...envoi, ...corrige }, null), false, JSON.stringify(corrige));
  }
  assert.equal(memeSaisie(commande, envoi, '990000000000000001'), false);
});

test('réduction d’une commande modifiée : au taux du devis, sans dérive, et elle revient après un petit montant', () => {
  const devis = { sousTotal: 1000, reduction: 100 };
  assert.equal(reductionProportionnelle(4, devis), 0);
  assert.equal(reductionProportionnelle(1000, devis), 100);
  assert.equal(reductionProportionnelle(1000, { sousTotal: 0, reduction: 0 }), 0);
});

test('pseudoClient : jamais l’identifiant Discord à la place d’un pseudo manquant', () => {
  const discordId = '990000000000000001';
  assert.equal(pseudoClient({ discordId }), null);
  assert.equal(pseudoClient({ discordId, discordPseudo: discordId }), null);
  assert.equal(pseudoClient({ discordId, discordPseudo: 'jean' }), 'jean');
  assert.equal(pseudoClient({}), null);
});

test('calculerCommande : un total qui ne tient pas dans un entier est refusé, pas écrit', () => {
  const cher = [{ id: 1, nom: 'Or', prix: 2_147_483_647, enBoutique: true, disponible: true }];
  assert.equal(calculerCommande([{ id: 1, quantite: 1 }], cher, 'retrait', R).total, 2_147_483_647);
  assert.throws(() => calculerCommande([{ id: 1, quantite: 2 }], cher, 'retrait', R), /dépasse/);
  // la livraison compte dans la limite
  assert.throws(() => calculerCommande([{ id: 1, quantite: 1 }], cher, 'livraison', { fraisLivraison: 1, livraisonOfferteDes: null }), /dépasse/);
});

test('devis → commande : aucun frais de livraison en retrait, ceux du devis sinon', async () => {
  const tx = { commande: { create: async ({ data }: { data: Record<string, unknown> }) => data } } as unknown as Parameters<typeof creerCommandeDepuisDevis>[0];
  const devis = { id: 1, numeroFacture: 'D-1', clientNom: 'Client', sousTotal: 1000, livraison: 200, reduction: 100, total: 1100 };
  const creer = async (reception?: 'retrait' | 'livraison') => {
    const c = await creerCommandeDepuisDevis(tx, devis, [], { client: null, reception, compteId: null, journal: 'zz' });
    return [c.reception, c.livraison, c.total];
  };
  assert.deepEqual(await creer('retrait'), ['retrait', 0, 900]);
  assert.deepEqual(await creer('livraison'), ['livraison', 200, 1100]);
  assert.deepEqual(await creer(), ['livraison', 200, 1100]);   // accord en ligne : la réception suit le devis
});

test('commander : 401 sans identité Discord ; avec, la réponse porte le salon de la personne', async () => {
  const id = '900000000000000932';
  const article = await prisma.catalogueFacture.create({ data: { nom: 'zz-test salon', prix: 10, enBoutique: true } });
  await prisma.salonClient.create({ data: { discordId: id, salonId: '999999999999999932' } });
  const app = express();
  app.use(express.json());
  app.use(routes);
  const srv = app.listen(0);
  const commander = (cookie = '') => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/boutique/commandes`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ nom: 'zz-test', idUnique: 'zz-test', reception: 'retrait', lignes: [{ id: article.id, quantite: 1 }] }),
  });
  try {
    assert.equal((await commander()).status, 401);
    const r = await commander(`discord_leger=${encodeURIComponent(valeurCookieIdentite(id, 'zz-test'))}`);
    assert.equal(r.status, 201);
    // l'identifiant du salon peut être remplacé par la tâche de fond (salon disparu) : seule l'adresse est vérifiée
    assert.match((await r.json() as { salon: string }).salon, /^https:\/\/discord\.com\/channels\/\d*\/\d+$/);
  } finally {
    srv.close();
    await prisma.commande.deleteMany({ where: { discordId: id } });
    await prisma.salonClient.deleteMany({ where: { discordId: id } });
    await prisma.catalogueFacture.delete({ where: { id: article.id } });
    await prisma.$disconnect();
  }
});
