// ENTREPRISE — contrats de travail (contrats-travail.ts) : champs exigés, un seul document en attente, signature réservée
// à l'identité Discord de la fiche, document signé figé. Base réelle, lignes préfixées « zz-test » retirées à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Compte } from '../src/generated/prisma/client.js';
import { entreprise } from '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { DOCUMENTS, deciderGrade, enregistrer, envoyerLien, lireValeurs, modeleDuDocument, prochainDocument, signaturesAVoir, signer, supprimer } from '../src/entreprise/contrats-travail.js';
import type { ModeleDocument } from '../src/entreprise/contrats-travail-documents.js';
import { config } from '../src/socle/config.js';
import { prisma } from '../src/socle/db.js';
import { chargerGrades } from '../src/socle/droits.js';
import { appelBot } from '../src/socle/discord.js';
import { declarerParametres } from '../src/socle/parametres.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';

// document d'essai sans pièce d'identité : rien n'est écrit sur le stockage, et le test tourne sur un site sans document
const champs = [[{ cle: 'nais', libelle: 'Date de naissance', saisie: 'date' as const }], [{ cle: 'duree', libelle: 'Durée', saisie: 'nombre' as const, si: { champ: 'nais', vaut: '2000-01-01' } }]];
const modele = (type: 'contrat' | 'avenant'): ModeleDocument => ({ type, pages: 1, champPoste: 'poste', resume: '', sections: [{ titre: 'Essai', champs }], zones: [] });
const DISCORD = '990000000000000701';
const acteur = { id: 0, nom: 'Testeur', discordId: null, gradeCle: null } as unknown as Compte;
let initiaux: ModeleDocument[], employeId = 0;
const fiche = () => prisma.employe.findUniqueOrThrow({ where: { id: employeId } });
const identite = (id: string) => ({ id, pseudo: 'zz-test' });
const valeurs = { nais: '1998-05-14', sigE: 'Testeur', fait: '2026-12-13', modeSig: 'discord' };

before(async () => {
  initiaux = DOCUMENTS.splice(0, DOCUMENTS.length, modele('contrat'), modele('avenant'));
  employeId = (await prisma.employe.create({ data: { idUnique: 'zz-test-ct', idUniqueNormalise: 'zz-test-ct', prenom: 'Test', nom: 'Contrat', gradeCle: 'zz-test-ct', discordId: DISCORD } })).id;
});
after(async () => {
  DOCUMENTS.splice(0, DOCUMENTS.length, ...initiaux);
  await prisma.historiqueEmploye.deleteMany({ where: { employeId } });
  await prisma.employe.deleteMany({ where: { id: employeId } });   // ses documents partent en cascade
  await prisma.$disconnect();
});

test('un brouillon garde ce qu’il a ; l’envoi exige les champs visibles et refuse une valeur invalide', () => {
  const m = modele('contrat');
  assert.equal(lireValeurs(m, { intrus: 'x' }, false).valeurs.intrus, undefined, 'un champ inconnu ne passe pas');
  assert.throws(() => lireValeurs(m, {}, true), /date de naissance, signature de l’employeur, fait le\./);
  assert.ok(lireValeurs(m, valeurs, true), 'un champ masqué n’est pas exigé');
  assert.throws(() => lireValeurs(m, { ...valeurs, nais: '2000-01-01' }, true), /durée/);
  assert.throws(() => lireValeurs(m, { nais: '31/02/2000' }, false), /date invalide/);
});

test('un seul document en attente ; seul l’employé de la fiche signe, une fois ; signé, rien ne bouge', async () => {
  const d = await enregistrer(acteur, await fiche(), null, { action: 'envoyer', valeurs }, 'Testeur');
  assert.equal(d.statut, 'attente');
  await assert.rejects(async () => enregistrer(acteur, await fiche(), null, { valeurs }, 'Testeur'), /déjà en attente/);
  assert.equal(await prochainDocument(acteur, await fiche(), [d]), null);
  await assert.rejects(signer(d.jeton!, identite('990000000000000702'), 'Test Contrat'), /autre personne/);
  await assert.rejects(signer(d.jeton!, identite(DISCORD), ' '), /nom pour signer/);
  DOCUMENTS[0] = { ...modele('contrat'), pages: 9 };   // le site change son document après l'envoi
  await signer(d.jeton!, identite(DISCORD), 'Test Contrat');
  await assert.rejects(signer(d.jeton!, identite(DISCORD), 'Test Contrat'), /a déjà servi/);
  const signe = await prisma.documentContrat.findUniqueOrThrow({ where: { id: d.id } });
  assert.equal(signe.statut, 'signe');
  assert.equal(modeleDuDocument(signe).pages, 1, 'le document signé garde la description de l’envoi');
  await assert.rejects(async () => enregistrer(acteur, await fiche(), d.id, { valeurs }, 'Testeur'), /ne se modifie plus/);
  await assert.rejects(supprimer(acteur, signe, 'Testeur'), /ne se supprime pas/);
  assert.equal((await prochainDocument(acteur, await fiche(), [signe]))?.type, 'avenant');
});

test('un minimum supérieur au maximum est refusé à l’envoi, gardé en brouillon', () => {
  const m = modele('contrat');
  m.sections = [{ titre: 'Primes', champs: [{ cle: 'pMin', libelle: 'Prime minimale', saisie: 'nombre' }, { cle: 'pMax', libelle: 'Prime maximale', saisie: 'nombre', auMoins: 'pMin' }] }];
  const primes = { ...valeurs, pMin: '50000', pMax: '5000' };
  assert.throws(() => lireValeurs(m, primes, true), /Prime maximale : ne peut pas être inférieur/);
  assert.ok(lireValeurs(m, primes, false));
  assert.ok(lireValeurs(m, { ...primes, pMax: '50000' }, true));
});

test('Accueil : des signatures déjà vues ne masquent pas la suivante', async () => {
  const envoyeParId = 2_000_000_001;
  const ligne = (vuLe: Date | null, jour: number) => ({ employeId, type: 'avenant', numero: 100 + jour, valeurs: {}, grades: {}, statut: 'signe', signataireDiscordId: DISCORD, envoyeParId, vuLe, signeLe: new Date(Date.UTC(2026, 0, jour)) });
  await prisma.documentContrat.createMany({ data: [...Array.from({ length: 20 }, (_x, i) => ligne(new Date(), i + 1)), ligne(null, 21)] });
  assert.equal((await signaturesAVoir({ ...acteur, id: envoyeParId })).length, 1);
});

test('lien : ticket partagé seulement après confirmation de ce qui a été montré ; rien pour un employé parti', { skip: !config.discord.simulation }, async () => {
  const cle = 'site.agenda_categories_tickets', avant = reglage(cle), autre = '990000000000000703';
  await prisma.documentContrat.deleteMany({ where: { employeId } });
  await prisma.compte.create({ data: { discordId: autre, pseudo: 'zz-test-autre' } });
  declarerParametres(entreprise.parametres ?? []);
  try {
    await definirReglage(cle, '900000000000000103');
    await appelBot('POST', `/guilds/${config.discord.guildId}/channels`, { name: 'ticket-zz-test', parent_id: '900000000000000103', permission_overwrites: [{ id: DISCORD, type: 1 }, { id: autre, type: 1 }] });
    const d = await enregistrer(acteur, await fiche(), null, { action: 'envoyer', valeurs }, 'Testeur');
    const envoi = async (confirme?: string) => envoyerLien(acteur, d, await fiche(), confirme);
    const demande = await envoi();
    assert.ok('aConfirmer' in demande);
    assert.match(demande.aConfirmer.texte, /ticket-zz-test/);
    assert.ok('aConfirmer' in await envoi('autre-chose'));
    assert.equal((await prisma.documentContrat.findUniqueOrThrow({ where: { id: d.id } })).envoyeLe, null, 'rien n’est parti');
    assert.deepEqual(await envoi(demande.aConfirmer.confirme), { ou: 'ticket' });
    await prisma.employe.update({ where: { id: employeId }, data: { statut: 'inactif' } });
    await assert.rejects(envoi(), /est parti/);
  } finally {
    await definirReglage(cle, avant ?? null);
    await prisma.compte.deleteMany({ where: { discordId: autre } });
  }
});

test('le grade signé ne s’applique pas sans « Modifier une fiche »', async () => {
  const grades = [
    { cle: 'zz-test-ct-chef', libelle: 'zz-test-ct-chef', position: 940, permissions: ['rh-voir', 'comptes'] },
    { cle: 'zz-test-ct', libelle: 'zz-test-ct', position: 941, permissions: [] },
    { cle: 'zz-test-ct-neuf', libelle: 'zz-test-ct-neuf', position: 942, permissions: [] },
  ];
  await prisma.grade.createMany({ data: grades });
  await chargerGrades();
  DOCUMENTS[0] = modele('contrat');
  try {
    await prisma.documentContrat.deleteMany({ where: { employeId } });
    const d = await prisma.documentContrat.create({ data: { employeId, type: 'contrat', numero: 0, valeurs: { poste: 'zz-test-ct-neuf' }, grades: {}, statut: 'signe', signeLe: new Date() } });
    await assert.rejects(deciderGrade({ ...acteur, gradeCle: 'zz-test-ct-chef' }, await fiche(), d.id, true, 'Testeur'), /Modifier une fiche/);
    assert.equal((await fiche()).gradeCle, 'zz-test-ct');
  } finally {
    await prisma.grade.deleteMany({ where: { cle: { in: grades.map(g => g.cle) } } });
    await chargerGrades();
  }
});
