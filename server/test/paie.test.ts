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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/socle/config.js';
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

test('primesHtml : paliers, estimation des ventes', () => {
  const html = primesHtml({ paliers: [{ seuil: 5000, prime: 5000 }], quotaArrivee: 4000, prixMoyen: 8 }).replace(/[\u00a0\u202f]/g, ' ');
  assert.ok(html.includes('+ 5 000 $') && html.includes('dès 5 000 unités vendues') && html.includes('en moyenne'));
  assert.ok(html.includes('≈ 40 000 $ de ventes'));
  assert.ok(html.includes('À l’arrivée, le quota est de 4 000 unités'));   // quota sans prime : dit dans l'introduction
  const sans = primesHtml({ paliers: [{ seuil: 5000, prime: 5000 }], quotaArrivee: 0, prixMoyen: null });
  assert.ok(!sans.includes('de ventes') && !sans.includes('l’arrivée') && !sans.includes('primes__note'));
  const deux = primesHtml({ paliers: [{ seuil: 100, prime: 500 }, { seuil: 250, prime: 1500 }], quotaArrivee: 100, prixMoyen: null });
  assert.equal(deux.match(/Votre quota à l’arrivée/g)?.length, 1);   // quota qui est un palier : dit sur ce palier
  assert.ok(deux.includes('--r:0.500') && deux.includes('--r:1.000') && deux.includes('Seul le palier le plus haut'));
  assert.ok(deux.includes('plus la prime monte'));
  // un seul palier, ou des primes qui ne montent pas toutes : la phrase serait fausse
  for (const paliers of [[{ seuil: 100, prime: 500 }], [{ seuil: 100, prime: 500 }, { seuil: 200, prime: 500 }], [{ seuil: 100, prime: 900 }, { seuil: 200, prime: 500 }]]) {
    const autre = primesHtml({ paliers, quotaArrivee: 0, prixMoyen: null });
    assert.ok(!autre.includes('plus la prime monte') && autre.includes('dépend du palier atteint'));
  }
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

test('aperçu des primes de la gestion (gestion/paie.js) : même balisage que la vitrine', () => {
  const page = readFileSync(join(config.root, 'gestion/paie.js'), 'utf8').replace(/\r/g, '');
  const code = page.slice(page.indexOf('const nombre = n =>'), page.indexOf("document.querySelectorAll('[data-ajouter-palier]')"));
  const apercu = new Function(`${code}; return primesHtml;`)() as typeof primesHtml;
  const paliers = [1000, 2500, 5000, 7000, 9000, 11000, 13000, 15000, 17000].map((seuil, i) => ({ seuil, prime: (i + 1) * 500 }));
  for (const p of [{ paliers, quotaArrivee: 2500, prixMoyen: 8.4 }, { paliers: paliers.slice(0, 1), quotaArrivee: 4000, prixMoyen: null }, { paliers: paliers.slice(0, 3), quotaArrivee: 0, prixMoyen: 12 },
    { paliers: [paliers[1]!, { seuil: 6000, prime: 100 }], quotaArrivee: 0, prixMoyen: null }])
    assert.equal(apercu(p), primesHtml(p));
});
