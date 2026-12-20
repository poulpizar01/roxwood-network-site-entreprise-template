// ENTREPRISE — membres en service (src/entreprise/services-duty.ts) : lecture d'un événement « monitoring.duty » du bot entreprise,
// forme reprise de son code (src/services/monitoringService.ts). Rien n'est deviné : une forme inattendue est ignorée.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parisVersDate } from '../src/entreprise/agenda-regles.js';
import { limiteCloture16h, trouverFiche } from '../src/entreprise/services.js';
import { lireDuty } from '../src/entreprise/services-duty.js';

const SENT = '2026-10-12T18:04:00.000Z';
const charge = (direction: unknown, extra: Record<string, unknown> = {}) => ({
  jobId: 'exemple', playerDiscord: '411111111111111111', playerName: 'Grey Brook', description: 'prise de service (Exemple)', parsed: { direction }, ...extra,
});

test('prise et fin de service lues', () => {
  const debut = lireDuty(charge('in'), SENT);
  assert.equal(debut?.sens, 'debut');
  assert.equal(debut?.discordId, '411111111111111111');
  assert.equal(debut?.nom, 'Grey Brook');
  assert.equal(debut?.instant.toISOString(), SENT);
  assert.equal(lireDuty(charge('out'), SENT)?.sens, 'fin');
});

test('même événement renvoyé : même identifiant (rien de créé deux fois)', () => {
  assert.equal(lireDuty(charge('in'), SENT)?.serviceId, lireDuty(charge('in'), SENT)?.serviceId);
  assert.notEqual(lireDuty(charge('in'), SENT)?.serviceId, lireDuty(charge('in'), '2026-10-12T19:00:00.000Z')?.serviceId);
});

test('forme inattendue : ignorée', () => {
  assert.equal(lireDuty(charge(null), SENT), null);                                   // journal non reconnu par le bot
  assert.equal(lireDuty(charge('sideways'), SENT), null);
  assert.equal(lireDuty(charge('in', { playerDiscord: 'abc' }), SENT), null);         // pas un identifiant Discord
  assert.equal(lireDuty(charge('in'), 'pas une date'), null);
  assert.equal(lireDuty('texte', SENT), null);
  assert.equal(lireDuty(null, SENT), null);
});

test('nom nettoyé : ni mise en forme ni mention', () => {
  assert.equal(lireDuty(charge('in', { playerName: '**@everyone** <Grey>' }), SENT)?.nom, 'everyone Grey');
});

test('clôture quotidienne à 16 h, heure de Paris', () => {
  // avant 16 h : l'échéance est celle de la veille
  assert.equal(limiteCloture16h(parisVersDate('2026-10-12', '14:00')).toISOString(), parisVersDate('2026-10-11', '16:00').toISOString());
  // après 16 h : celle du jour même
  assert.equal(limiteCloture16h(parisVersDate('2026-10-12', '17:00')).toISOString(), parisVersDate('2026-10-12', '16:00').toISOString());
  // exactement à 16 h : déjà sonné
  assert.equal(limiteCloture16h(parisVersDate('2026-10-12', '16:00')).toISOString(), parisVersDate('2026-10-12', '16:00').toISOString());
});

test('date de log future, antérieure à 2020 ou illisible : l’heure d’envoi', () => {
  const futur = new Date(Date.now() + 3600e3).toISOString();
  for (const log of [futur, '2019-05-01T10:00:00Z', 'hier soir']) assert.equal(lireDuty(charge('in', { logTimestamp: log }), SENT)?.instant.toISOString(), SENT);
  assert.equal(lireDuty(charge('in', { logTimestamp: '2026-10-12T17:59:00Z' }), SENT)?.instant.toISOString(), '2026-10-12T17:59:00.000Z');
});

test('repli par nom : une seule fiche active sans ID Discord, sinon personne', () => {
  const ev = lireDuty(charge('in', { playerName: 'Grey Brook' }), SENT)!;
  const f = (id: number, statut: string, discordId: string | null) => ({ id, prenom: 'Grey', nom: 'Brook', discordId, statut });
  assert.equal(trouverFiche([f(1, 'actif', null)], ev)?.id, 1);
  assert.equal(trouverFiche([f(1, 'inactif', null)], ev), null, 'une fiche inactive ne compte pas');
  assert.equal(trouverFiche([f(1, 'actif', null), f(2, 'actif', null)], ev), null, 'homonymes : personne');
  assert.equal(trouverFiche([f(1, 'actif', '422222222222222222')], ev), null, 'fiche d’un autre compte Discord');
});

import { seChevauchent, verifierAnomalieAgissable } from '../src/entreprise/services.js';
import type { Compte, Employe } from '../src/generated/prisma/client.js';

test('chevauchement de services : plages qui se recoupent, pas celles qui se touchent ; un service ouvert court sans fin', () => {
  const h = (n: number) => new Date(Date.UTC(2026, 10, 4, n));
  assert.equal(seChevauchent({ debut: h(10), fin: h(12) }, { debut: h(11), fin: h(13) }), true);
  assert.equal(seChevauchent({ debut: h(10), fin: h(14) }, { debut: h(11), fin: h(12) }), true);   // incluse
  assert.equal(seChevauchent({ debut: h(10), fin: h(12) }, { debut: h(12), fin: h(13) }), false);  // se touchent
  assert.equal(seChevauchent({ debut: h(10), fin: h(12) }, { debut: h(8), fin: h(9) }), false);
  assert.equal(seChevauchent({ debut: h(10), fin: h(12) }, { debut: h(11), fin: null }), true);    // ouvert après le début
  assert.equal(seChevauchent({ debut: h(10), fin: h(12) }, { debut: h(13), fin: null }), false);
});

test('anomalie : une fiche sans ID Discord ne se corrige que par le propriétaire (auto-attribution indétectable)', () => {
  const acteur = (proprietaire: boolean) => ({ id: 1, discordId: '411111111111111111', gradeCle: 'zz-test', proprietaire }) as unknown as Compte;
  const fiche = (discordId: string | null) => ({ id: 5, discordId, gradeCle: 'zz-test' }) as unknown as Employe;
  assert.throws(() => verifierAnomalieAgissable(acteur(false), { employeId: 5, discordId: null }, fiche(null)), /Reliez d’abord la fiche à son compte Discord\./);
  assert.doesNotThrow(() => verifierAnomalieAgissable(acteur(true), { employeId: 5, discordId: null }, fiche(null)));
  // le service porte l'ID de l'acteur même si la fiche ne le porte pas : c'est bien lui
  assert.throws(() => verifierAnomalieAgissable(acteur(false), { employeId: 5, discordId: '411111111111111111' }, fiche('422222222222222222')), /propres heures|hiérarchie|grade/i);
});
