// SOCLE — le jeton (nonce) n'est posé que sur les <script> du gabarit, jamais sur ceux insérés après coup par le serveur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Response } from 'express';
import { renderFile, withNonce } from '../src/socle/site.js';

test('withNonce : jeton sur les scripts du gabarit (et celui de FolkOS), pas sur une balise injectée', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'nonce-')), 'p.html');
  writeFileSync(f, '<!doctype html><html><head></head><body><script>a()</script><script src="/x.js"></script>{{AVIS}}</body></html>');
  const html = renderFile(f).replace('{{AVIS}}', '<script>evil()</script>');
  const sortie = withNonce(html, { locals: { cspNonce: 'N0NCE' } } as unknown as Response);
  assert.equal(sortie.match(/<script nonce="N0NCE"/g)?.length, 3);   // folkos + 2 du gabarit
  assert.ok(sortie.includes('<script>evil()</script>'));
  assert.ok(!/data-r=/.test(sortie));
});
