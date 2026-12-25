// ENTREPRISE — plafonds d'une saisie de facture ou de devis (routes/compta.ts, construireLigneFacture) : prix unitaire et
// livraison bornés à MONTANT_MAX comme le formulaire ; au-delà, un refus clair plutôt qu'une ligne qui disparaît en silence.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { MONTANT_MAX, construireLigneFacture } from '../src/entreprise/routes/compta.js';
import { Refus } from '../src/entreprise/refus.js';

const corps = (extra: Record<string, unknown> = {}) => ({ clientNom: 'zz-test', articles: [{ name: 'a', quantity: 1, unitPrice: 100 }], ...extra });

test('prix et livraison exactement au plafond : acceptés', () => {
  const l = construireLigneFacture(corps({ articles: [{ name: 'a', quantity: 1, unitPrice: MONTANT_MAX }], livraison: MONTANT_MAX }), null, false);
  assert.equal(l.total, 2 * MONTANT_MAX);
});

test('prix au-dessus du plafond : refusé, la ligne ne disparaît pas', () => {
  assert.throws(() => construireLigneFacture(corps({ articles: [{ name: 'a', quantity: 1, unitPrice: MONTANT_MAX + 1 }] }), null, false), Refus);
});

test('livraison au-dessus du plafond ou négative : refusée', () => {
  assert.throws(() => construireLigneFacture(corps({ livraison: MONTANT_MAX + 1 }), null, false), Refus);
  assert.throws(() => construireLigneFacture(corps({ livraison: -1 }), null, false), Refus);
});

test('100 lignes au plus par facture, 50 par devis', () => {
  const lignes = (n: number) => corps({ articles: Array.from({ length: n }, () => ({ name: 'a', quantity: 1, unitPrice: 1 })) });
  assert.equal(construireLigneFacture(lignes(100), null, false).total, 100);
  assert.throws(() => construireLigneFacture(lignes(101), null, false), Refus);
  assert.throws(() => construireLigneFacture(lignes(51), null, true), Refus);
});
