// ENTREPRISE — RIB d'une facture (facture.ts) : réglage par défaut, lecture d'une saisie, et copie figée à la signature (une
// facture déjà signée ne change pas si son RIB est corrigé ensuite). Base réelle, lignes « zz-test » retirées à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { definirReglage, reglage } from '../src/socle/reglages.js';
import { CLE_RIB, RIB_MAX, lireRib, ribParDefaut, signerFacture } from '../src/entreprise/facture.js';

const avant = reglage(CLE_RIB);
after(async () => {
  await definirReglage(CLE_RIB, avant);
  await prisma.facture.deleteMany({ where: { clientNom: { startsWith: 'zz-test' } } });
  await prisma.$disconnect();
});

test('lireRib : espaces retirés, longueur bornée, rien devient vide', () => {
  assert.equal(lireRib('  20042 '), '20042');
  assert.equal(lireRib(undefined), '');
  assert.equal(lireRib('x'.repeat(RIB_MAX + 20)).length, RIB_MAX);
});

test('ribParDefaut suit le réglage, et revient à vide quand il est retiré', async () => {
  await definirReglage(CLE_RIB, '20042');
  assert.equal(ribParDefaut(), '20042');
  await definirReglage(CLE_RIB, null);
  assert.equal(ribParDefaut(), '');
});

test('une facture signée garde le RIB que le client a lu', async () => {
  const jeton = 'b7'.repeat(24);   // 48 caractères hexadécimaux, comme un vrai jeton
  const f = await prisma.facture.create({ data: {
    source: 'manuel', clientNom: 'zz-test rib', numeroFacture: 'zz-test', sousTotal: 100, total: 100, statutPaiement: 'EN_ATTENTE',
    rib: '20042', signatureJeton: jeton, signatureExpireLe: new Date(Date.now() + 3600e3),
  } });
  await signerFacture(jeton, { id: '990000000000000931', pseudo: 'zz-test-client' });
  await prisma.facture.update({ where: { id: f.id }, data: { rib: '99999' } });
  const apres = await prisma.facture.findUniqueOrThrow({ where: { id: f.id } });
  assert.equal(apres.rib, '99999');
  assert.equal((apres.signatureDocumentFige as { rib: string }).rib, '20042');
});
