// ENTREPRISE — règle « fiche sans ID Discord » de verifierHierarchie (pur : aucune base) : changer le grade d'une fiche qui
// n'est reliée à aucun compte exige de la relier d'abord, sauf pour le propriétaire.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Compte, Employe } from '../src/generated/prisma/client.js';
import '../src/entreprise/index.js';   // d'abord : charge les modules dans l'ordre voulu (sinon dépendance circulaire)
import { verifierHierarchie } from '../src/entreprise/rh.js';

const acteur = { discordId: '990000000000000201', proprietaire: false, gradeCle: 'zz-test-aucun' } as unknown as Compte;
const fiche = (discordId: string | null) => ({ discordId, gradeCle: 'zz-test-a' }) as unknown as Employe;

test('fiche sans ID Discord : changer son grade est refusé hors propriétaire', () => {
  assert.throws(() => verifierHierarchie(acteur, fiche(null), 'zz-test-b'), /Reliez d’abord la fiche à son compte Discord/);
});
test('fiche sans ID Discord : le propriétaire passe', () => {
  assert.doesNotThrow(() => verifierHierarchie({ ...acteur, proprietaire: true } as Compte, fiche(null), 'zz-test-b'));
});
test('fiche sans ID Discord : sans changement de grade, la règle ne s’applique pas', () => {
  assert.throws(() => verifierHierarchie(acteur, fiche(null), 'zz-test-a'), /grade égal ou supérieur/);   // refus de hiérarchie ordinaire, pas celui-ci
});
