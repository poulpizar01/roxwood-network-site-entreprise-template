// ENTREPRISE — contrats de travail (contrats-travail.ts) : champs exigés, un seul document en attente, signature réservée
// à l'identité Discord de la fiche, document signé figé. Base réelle, lignes préfixées « zz-test » retirées à la fin.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Compte } from '../src/generated/prisma/client.js';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { DOCUMENTS, enregistrer, lireValeurs, modeleDuDocument, prochainDocument, signer, supprimer } from '../src/entreprise/contrats-travail.js';
import type { ModeleDocument } from '../src/entreprise/contrats-travail-documents.js';
import { prisma } from '../src/socle/db.js';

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
