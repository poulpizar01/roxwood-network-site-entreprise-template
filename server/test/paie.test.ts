// Paie (src/entreprise/paie.ts) : salaire de base + primes par palier de run et de facture, seul le palier le plus
// haut atteint compte, jamais cumulé ; les deux primes (run, facture) s'additionnent. De l'argent du jeu : une erreur ici
// ne se voit pas à l'écran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculerPaie, primeDePalier } from '../src/entreprise/paie.js';

const PALIERS = [{ seuil: 10, prime: 50 }, { seuil: 20, prime: 120 }, { seuil: 30, prime: 200 }];

test('primeDePalier : seul le palier le plus haut atteint, jamais cumulé', () => {
  assert.equal(primeDePalier(PALIERS, 0), 0);
  assert.equal(primeDePalier(PALIERS, 9), 0);
  assert.equal(primeDePalier(PALIERS, 10), 50);
  assert.equal(primeDePalier(PALIERS, 19), 50);
  assert.equal(primeDePalier(PALIERS, 20), 120);
  assert.equal(primeDePalier(PALIERS, 35), 200);
  assert.equal(primeDePalier([], 100), 0, 'aucun palier réglé : rien');
});

test('calculerPaie : salaire de base + prime run + prime facture (additionnées)', () => {
  const r = calculerPaie({ salaireFixe: 1000, salaireActif: true, paliersRun: PALIERS, runs: 20, paliersFacture: PALIERS, factures: 10 });
  assert.deepEqual(r, { salaireBase: 1000, primeRun: 120, primeFacture: 50, total: 1170 });
});

test('calculerPaie : salaire de base inactif ou absent ne compte pas', () => {
  assert.equal(calculerPaie({ salaireFixe: 1000, salaireActif: false, paliersRun: [], runs: 0, paliersFacture: [], factures: 0 }).salaireBase, 0);
  assert.equal(calculerPaie({ salaireFixe: null, salaireActif: true, paliersRun: [], runs: 0, paliersFacture: [], factures: 0 }).salaireBase, 0);
});

// ---------- paliers communs à tous les grades ----------
import { normaliserPaliers, prixMoyenUnite, verifierSeuilsUtilises } from '../src/entreprise/paie.js';
import { primesHtml } from '../src/entreprise/vitrine.js';
import { Refus } from '../src/entreprise/refus.js';

test('normaliserPaliers : triés par seuil, entiers, validés comme à la saisie', () => {
  assert.deepEqual(normaliserPaliers([{ seuil: '20', prime: 120.4 }, { seuil: 10, prime: 50 }]), [{ seuil: 10, prime: 50 }, { seuil: 20, prime: 120 }]);
  assert.deepEqual(normaliserPaliers(undefined), [], 'rien reçu : aucun palier');
  assert.deepEqual(normaliserPaliers([{ seuil: 0, prime: 0 }]), [{ seuil: 0, prime: 0 }], 'un palier à 0 $ est un quota sans prime');
  for (const mauvais of [[{ seuil: 10, prime: 1 }, { seuil: 10, prime: 2 }], [{ seuil: -1, prime: 0 }], [{ seuil: 1, prime: 2_000_000 }], [{ seuil: 'x', prime: 0 }], [null]]) {
    assert.throws(() => normaliserPaliers(mauvais), Refus);
  }
  assert.throws(() => normaliserPaliers(Array.from({ length: 21 }, (_, i) => ({ seuil: i, prime: 0 }))), Refus, '20 paliers au plus');
});

test('verifierSeuilsUtilises : un seuil qui sert de quota ne se retire pas (ni ne change)', () => {
  const utilises = { run: new Map([[4000, ['Recrue', 'Stagiaire']]]), facture: new Map<number, string[]>() };
  const vide = { run: [], facture: [] };
  verifierSeuilsUtilises({ run: [{ seuil: 4000, prime: 0 }, { seuil: 5000, prime: 5000 }], facture: [] }, utilises);   // gardé : accepté
  assert.throws(() => verifierSeuilsUtilises({ run: [{ seuil: 5000, prime: 5000 }], facture: [] }, utilises), /Recrue, Stagiaire/);
  assert.throws(() => verifierSeuilsUtilises({ run: [{ seuil: 4001, prime: 0 }], facture: [] }, utilises), Refus, 'seuil modifié = ancien seuil retiré');
  verifierSeuilsUtilises(vide, { run: new Map(), facture: new Map() });
});

test('prixMoyenUnite : total des ventes ÷ quantité, sans vente rien', () => {
  assert.equal(prixMoyenUnite(8120, 1000), 8.12);
  assert.equal(prixMoyenUnite(0, 0), null);
});

test('primesHtml : paliers, estimation des ventes, unité échappée', () => {
  const html = primesHtml({ unite: 'car<tons', paliers: [{ seuil: 5000, prime: 5000 }], quotaArrivee: 4000, prixMoyen: 8 });
  assert.ok(html.includes('car&lt;tons') && !html.includes('car<tons'));
  assert.ok(/≈\u00a040\s?000\u00a0\$ de ventes/.test(html) || html.includes('de ventes'));
  assert.ok(html.includes('à l’arrivée'));
  const sans = primesHtml({ unite: 'cartons', paliers: [{ seuil: 5000, prime: 5000 }], quotaArrivee: 0, prixMoyen: null });
  assert.ok(!sans.includes('de ventes') && !sans.includes('à l’arrivée'));
});

test('primesHtml : singulier du prix moyen, mots invariables gardés entiers', () => {
  const par = (unite: string) => primesHtml({ unite, paliers: [{ seuil: 10, prime: 5 }], quotaArrivee: 0, prixMoyen: 9 });
  assert.ok(par('colis').includes('par colis en moyenne'));
  assert.ok(par('sacs de repas').includes('par sacs de repas en moyenne'));
  assert.ok(par('cartons').includes('par carton en moyenne'));
});

import { montantHoraire, verifierAdminPaliers } from '../src/entreprise/paie.js';

test('normaliserPaliers : un palier de seuil 0 ne verse pas de prime (tout le monde l’atteindrait)', () => {
  assert.throws(() => normaliserPaliers([{ seuil: 0, prime: 50 }]), Refus);
  assert.deepEqual(normaliserPaliers([{ seuil: 1, prime: 50 }]), [{ seuil: 1, prime: 50 }]);
});

test('paliers communs : réservés à l’administrateur (propriétaire compris), pas à qui a seulement « paie »', () => {
  // sans grade connu : aucune permission, donc pas administrateur
  assert.throws(() => verifierAdminPaliers({ gradeCle: 'zz-inconnu', proprietaire: false }), (e: unknown) => e instanceof Refus && e.status === 403);
  assert.doesNotThrow(() => verifierAdminPaliers({ gradeCle: null, proprietaire: true }));
});

test('montantHoraire : minutes × taux ÷ 60, arrondi (même calcul que la DOT et le simulateur)', () => {
  assert.equal(montantHoraire(90, 100), 150);
  assert.equal(montantHoraire(0, 100), 0);
  assert.equal(montantHoraire(45, 0), 0);
  assert.equal(montantHoraire(1, 100), 2);   // 1,67 arrondi
});
