// ENTREPRISE — modules.ts : une permission qui en exige une d'un module doit appartenir elle aussi à un module, sinon le
// serveur refuse de démarrer chez un site qui éteint ce module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODULES } from '../src/entreprise/modules.js';
import { permissions } from '../src/entreprise/permissions.js';

const deModule = new Set(Object.values(MODULES).flatMap(m => m.permissions));
test('aucune permission ne reste orpheline quand un module est éteint', () => {
  for (const p of permissions) if (p.requiert?.some(r => deModule.has(r))) assert.ok(deModule.has(p.cle), p.cle);
});
