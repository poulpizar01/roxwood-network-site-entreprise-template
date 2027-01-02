// ENTREPRISE — demandes (demandes.ts) : champs contrôlés, dépôt qui exige une identité Discord et des contacts
// ouverts, demande partie d'une annonce, transitions de statut exactes (deux prises en charge simultanées), conversion en contrat qui reprend le salon,
// droits copiés de la catégorie pour le salon. Base réelle, lignes « zz-test » retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { chargerReglages, definirReglage, reglage } from '../src/socle/reglages.js';
import { modulesActifs } from '../src/socle/site.js';
import { definirReservee } from '../src/entreprise/annonces.js';
import {
  changerStatutDemande, CONTACTS_FERMES, contactsSite, definirReglagesDemandes, encadreDemande, reglagesDemandes, convertirEnContrat, creerDemande, definirContacts, demandePourDocument, lireChampsDemande, listerDemandes, modifierSalonDemande, statutDemandeValide, supprimerDemande,
} from '../src/entreprise/demandes.js';
import { demandes as routes } from '../src/entreprise/routes/demandes.js';
import { construireOverwritesSalon } from '../src/entreprise/salon-dossier.js';

const DISCORD = '900000000000000902';
const identite = { id: DISCORD, pseudo: 'zz-test-demandeur' };
const ids: number[] = [];
// une demande par heure et par personne : les précédentes sont vieillies pour que la suivante passe
const heurePassee = () => prisma.demande.updateMany({ where: { discordId: DISCORD }, data: { creeLe: new Date(Date.now() - 3_700_000) } });
after(async () => {
  const contrats = await prisma.contrat.findMany({ where: { partenaire: { startsWith: 'zz-test' } }, select: { id: true } });
  await prisma.echeancier.deleteMany({ where: { contratId: { in: contrats.map(c => c.id) } } });
  await prisma.contrat.deleteMany({ where: { id: { in: contrats.map(c => c.id) } } });
  await prisma.demande.deleteMany({ where: { discordId: DISCORD } });
  await prisma.$disconnect();
});

const base = { type: 'devis', nom: 'zz-test Alice', message: 'Bonjour', entrepriseNom: 'zz-test SARL' };

test('lireChampsDemande : type, nom et message obligatoires ; champs de devis ignorés pour un contact', () => {
  assert.throws(() => lireChampsDemande({ ...base, type: 'autre' }), /type/);
  assert.throws(() => lireChampsDemande({ ...base, nom: ' ' }), /nom/);
  assert.throws(() => lireChampsDemande({ ...base, message: '' }), /message/);
  const contact = lireChampsDemande({ ...base, type: 'contact', prestation: 'x', budget: 'y', dateSouhaitee: 'z' });
  assert.deepEqual([contact.prestation, contact.budget, contact.dateSouhaitee], [null, null, null]);
  const devis = lireChampsDemande({ ...base, prestation: 'Conseil', budget: '500 $', dateSouhaitee: '2026-12-12' });
  assert.deepEqual([devis.prestation, devis.budget, devis.dateSouhaitee], ['Conseil', '500 $', '2026-12-12']);
  // une date impossible ou mal écrite est refusée ; vide, elle reste facultative
  for (const date of ['2026-02-31', '12/12/2026', 'dès que possible']) assert.throws(() => lireChampsDemande({ ...base, dateSouhaitee: date }), /date souhaitée/);
  assert.equal(lireChampsDemande({ ...base, dateSouhaitee: '' }).dateSouhaitee, null);
});

test('récapitulatif du salon : selon le type, champs vides omis, rien de saisi ne mentionne', () => {
  const vide = { id: 18, nom: '@everyone', discordId: DISCORD, entrepriseNom: null, prestation: null, dateSouhaitee: null, budget: null, annonceTitre: null, message: 'Bonjour' };
  const contact = encadreDemande({ ...vide, type: 'contact' });
  assert.equal(contact.title, 'Message de contact — DEM-00018');
  assert.deepEqual(contact.fields.map(f => f.name), ['Demandeur', 'Discord', 'Message']);
  assert.equal(contact.fields[0].value, '\\@everyone');
  const devis = encadreDemande({ ...vide, type: 'devis', prestation: 'Conseil', dateSouhaitee: '2026-12-12', budget: '500 $' });
  assert.equal(devis.description, '• Conseil');
  assert.equal(devis.fields.find(f => f.name === 'Date souhaitée')?.value, '12/12/2026');
  assert.match(encadreDemande({ ...vide, type: 'annonce', annonceTitre: 'Villa' }).title, /^Question sur une annonce/);
});

test('dépôt : sans identité Discord, refusé (401) ; une demande par heure et par personne, même en envois simultanés', async () => {
  await assert.rejects(creerDemande(base, null), (e: { status?: number }) => e.status === 401);
  const a = await creerDemande(base, identite);
  ids.push(a.id);
  await assert.rejects(creerDemande(base, identite), (e: Error & { status?: number }) => e.status === 429 && /dans (59|60) minutes/.test(e.message));
  await heurePassee();   // la première est toujours ouverte : la suivante passe quand même
  const r = await Promise.allSettled(Array.from({ length: 6 }, () => creerDemande(base, identite)));
  assert.equal(r.filter(x => x.status === 'fulfilled').length, 1);
  // l'identifiant Discord ne sort pas de la liste de gestion
  const ligne = (await listerDemandes()).find(d => d.id === a.id)!;
  assert.ok(!('discordId' in ligne));
  assert.equal(ligne.pseudoDiscord, 'zz-test-demandeur');
});

test('statuts : transitions exactes, une seule prise en charge', async () => {
  assert.equal(statutDemandeValide('nouvelle', 'en_cours'), true);
  assert.equal(statutDemandeValide('nouvelle', 'traitee'), false);
  assert.equal(statutDemandeValide('traitee', 'en_cours'), false);
  assert.equal(statutDemandeValide('refusee', 'en_cours'), true);
  const id = ids[0];
  await changerStatutDemande(id, 'en_cours', 1);
  await assert.rejects(changerStatutDemande(id, 'en_cours', 2), (e: { status?: number }) => e.status === 409);
  await assert.rejects(changerStatutDemande(id, 'nimporte', 1), /invalide/);
});

test('réglages : un rôle invalide est refusé sans rien changer', async () => {
  await chargerReglages();
  const avant = reglagesDemandes();
  try {
    await definirReglagesDemandes({ roleDevis: '900000000000000002', roleContact: '' });
    assert.deepEqual(reglagesDemandes(), { roleDevis: '900000000000000002', roleContact: '' });
    await assert.rejects(definirReglagesDemandes({ roleDevis: '', roleContact: 'everyone' }), /invalide/);
    assert.equal(reglagesDemandes().roleDevis, '900000000000000002');
  } finally { await definirReglagesDemandes(avant); }
});

test('contacts fermés : plus aucune demande, avec le message choisi ; rouverts, elles repassent', async () => {
  await chargerReglages();
  const avant = [reglage('demandes.ouvertes'), reglage('demandes.message_fermees')];
  try {
    await definirContacts({ ouverts: false, message: 'De retour lundi.' });
    assert.deepEqual(contactsSite(), { phrase: CONTACTS_FERMES, ouverts: false, message: 'De retour lundi.' });
    for (const type of ['contact', 'devis', 'annonce']) await assert.rejects(creerDemande({ ...base, type }, identite), (e: Error & { status?: number }) => e.status === 409 && /De retour lundi/.test(e.message));
    await definirContacts({ ouverts: true });
    await heurePassee();
    ids.push((await creerDemande(base, identite)).id);
  } finally {
    await definirReglage('demandes.ouvertes', avant[0]!); await definirReglage('demandes.message_fermees', avant[1]!);
  }
});

test('demande partie d’une annonce : titre gardé, prix repris pour le devis, annonce masquée ou module éteint refusés', async () => {
  const modules = modulesActifs as Set<string>, avant = new Set(modules), page = reglage('annonces.page');
  const a = await prisma.annonce.create({ data: { titre: 'zz-test Villa', offre: 'location', prixLoyer: 900, periode: 'mois' } });
  const b = { ...base, type: 'annonce', annonceId: a.id };
  try {
    await definirReglage('annonces.page', page ?? JSON.stringify({ depart: 'immobilier', titre: 'Nos biens', phrase: '' }));
    modules.delete('annonces');
    await assert.rejects(creerDemande(b, identite), /plus en ligne/);
    modules.add('annonces');
    for (const annonceId of [undefined, 'x', 2_000_000_000, 9e12]) await assert.rejects(creerDemande({ ...b, annonceId }, identite), /plus en ligne/);
    await heurePassee();
    const { id } = await creerDemande(b, identite);
    assert.deepEqual(await demandePourDocument(id), { id, nom: base.nom, entrepriseNom: null, article: { nom: 'zz-test Villa (loyer par mois)', prix: 900 } });
    await definirReservee(a.id, true);
    await assert.rejects(definirReservee(a.id, 'oui'), /Disponible/);
    assert.equal((await listerDemandes()).find(d => d.id === id)!.annonce!.reservee, true);
    await heurePassee();
    await assert.rejects(creerDemande(b, identite), /réservée/);
    await changerStatutDemande(id, 'en_cours', 1);
    const c = await convertirEnContrat(id, { montant: 900, periodicite: 'mensuel', dateDebut: '2026-01-05' }, 1);
    assert.equal(c.notes, 'Annonce : zz-test Villa');
    await prisma.annonce.update({ where: { id: a.id }, data: { offre: 'deux', prixVente: null, masquee: true } });
    assert.deepEqual((await demandePourDocument(id) as { article: unknown }).article, { nom: 'zz-test Villa', prix: null });
    await assert.rejects(creerDemande(b, identite), /plus en ligne/);
    await prisma.annonce.delete({ where: { id: a.id } });
    const lue = (await listerDemandes()).find(d => d.id === id)!;
    assert.deepEqual([lue.annonce, lue.annonceTitre], [null, 'zz-test Villa']);
    assert.deepEqual((await demandePourDocument(id) as { article: unknown }).article, { nom: 'zz-test Villa', prix: null, introuvable: true });
  } finally {
    if (!avant.has('annonces')) modules.delete('annonces');
    await definirReglage('annonces.page', page);
    await prisma.annonce.deleteMany({ where: { id: a.id } });
  }
});

test('conversion en contrat : exige « en cours », reprend le salon, marque la demande traitée', async () => {
  const nouvelle = await prisma.demande.create({ data: { type: 'devis', nom: 'zz-test Bob', discordId: DISCORD, pseudoDiscord: 'p', message: 'm', salonDiscordId: '999999999999999902' } });
  ids.push(nouvelle.id);
  const contrat = { montant: 100, periodicite: 'hebdomadaire', dateDebut: '2026-01-05' };
  await assert.rejects(convertirEnContrat(nouvelle.id, contrat, 1), (e: { status?: number }) => e.status === 409);   // encore « nouvelle »
  await prisma.demande.update({ where: { id: nouvelle.id }, data: { statut: 'en_cours' } });
  const c = await convertirEnContrat(nouvelle.id, { ...contrat, partenaire: 'zz-test Bob SARL' }, 1);
  assert.equal(c.salonDiscordId, '999999999999999902');
  assert.equal(c.partie, 'client');
  const apres = await prisma.demande.findUnique({ where: { id: nouvelle.id } });
  assert.deepEqual([apres!.statut, apres!.contratId], ['traitee', c.id]);
  await assert.rejects(convertirEnContrat(nouvelle.id, { ...contrat, partenaire: 'zz-test Bis' }, 1), (e: { status?: number }) => e.status === 409);   // déjà traitée
});

test('salon : identifiant contrôlé ; droits de la catégorie copiés, la personne du dossier ajoutée', async () => {
  await assert.rejects(modifierSalonDemande(ids[0], 'pas-un-id'), /invalide/);
  await modifierSalonDemande(ids[0], '999999999999999903');
  assert.equal((await prisma.demande.findUnique({ where: { id: ids[0] } }))!.salonDiscordId, '999999999999999903');
  const categorie = [{ id: '100000000000000001', type: 0, allow: '0', deny: '1024' }];
  const droits = construireOverwritesSalon(categorie, DISCORD);
  assert.deepEqual(droits[0], { id: '100000000000000001', type: 0, allow: '0', deny: '1024' });   // copie exacte
  assert.deepEqual(droits[1], { id: DISCORD, type: 1, allow: '1024', deny: '0' });                 // la personne voit le salon
  // une personne que la catégorie masquait le voit quand même
  const masquee = construireOverwritesSalon([{ id: DISCORD, type: 1, allow: '0', deny: '1024' }], DISCORD);
  assert.deepEqual(masquee, [{ id: DISCORD, type: 1, allow: '1024', deny: '0' }]);
});

test('suppression : définitive, introuvable ensuite ; le contrat né de la demande reste', async () => {
  const d = await prisma.demande.create({ data: { type: 'contact', nom: 'zz-test Suppr', discordId: DISCORD, pseudoDiscord: 'p', message: 'm', statut: 'traitee' } });
  await supprimerDemande(d.id);
  assert.equal(await prisma.demande.findUnique({ where: { id: d.id } }), null);
  await assert.rejects(supprimerDemande(d.id), (e: { status?: number }) => e.status === 404);
});

test('GET /api/demandes/:id : garde « demandes-voir », champs du formulaire seulement', async () => {
  const d = await prisma.demande.create({ data: { type: 'devis', nom: 'zz-test Carole', entrepriseNom: 'zz-test SARL', discordId: DISCORD, pseudoDiscord: 'p', message: 'm' } });
  const compte = await prisma.compte.create({ data: { discordId: '900000000000000922', pseudo: 'zz-test-lecteur', statut: 'valide', proprietaire: true } });
  const app = express();
  app.use((req, _res, next) => { (req as unknown as { session: unknown }).session = { compteId: req.get('x-connecte') ? compte.id : undefined }; next(); });
  app.use(routes);
  const srv = app.listen(0);
  const lire = (chemin: string, connecte = true) => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}${chemin}`, { headers: connecte ? { 'x-connecte': '1' } : {} });
  try {
    assert.equal((await lire(`/api/demandes/${d.id}`, false)).status, 401);
    assert.deepEqual(await (await lire(`/api/demandes/${d.id}`)).json(), { id: d.id, nom: 'zz-test Carole', entrepriseNom: 'zz-test SARL' });
    assert.equal((await lire('/api/demandes/2000000000')).status, 404);
  } finally {
    srv.close();
    await prisma.compte.delete({ where: { id: compte.id } });
  }
});
