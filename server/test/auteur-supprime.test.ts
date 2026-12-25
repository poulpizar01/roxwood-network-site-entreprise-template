// ENTREPRISE — compte supprimé : le nom de son auteur disparaît des sanctions, du suivi des commandes et des tirages annulés
// (index.ts, avantSuppressionCompte), retrouvé par compteId seulement. Base réelle, tout est annulé à la fin.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { entreprise } from '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { sansAuteur } from '../src/entreprise/boutique.js';
import type { TirageAnnule } from '../src/entreprise/tombola.js';

after(() => prisma.$disconnect());
const MOI = 987654, AUTRE = 987655, le = '2026-01-01T10:00:00.000Z';

test('suivi : le nom part des lignes du compte, pas de celles d’un homonyme', () => {
  const lignes = (textes: [string, number?][]) => textes.map(([texte, compteId]) => ({ le, texte, ...(compteId ? { compteId } : {}) }));
  const r = sansAuteur({ saisieParId: MOI, annuleePar: 'Alex Roy', journal: lignes([
    ['Saisie par Alex Roy pour @client'], ['Prête · Alex Roy', AUTRE], ['Modifiée par Alex Roy (total 1 200 $)', MOI], ['Marquée payée par Alex Roy'], ['Annulée par Alex Roy', MOI],
  ]) }, MOI);
  assert.deepEqual(r.journal.map(e => e.texte), [
    'Saisie par un compte supprimé pour @client', 'Prête · Alex Roy', 'Modifiée par un compte supprimé (total 1 200 $)', 'Marquée payée par Alex Roy', 'Annulée par un compte supprimé',
  ]);
  assert.ok(!('compteId' in r.journal[0]!) && !('compteId' in r.journal[2]!));
  assert.equal(r.annuleePar, null);
  assert.equal(sansAuteur({ saisieParId: null, annuleePar: 'client', journal: [] }, MOI).annuleePar, 'client');
});

test('suppression d’un compte : sanction, commande et tirage annulé perdent son nom', async () => {
  const annulation = (compteId: number): TirageAnnule => ({ tireeLe: le, annuleLe: le, motif: 'essai', par: 'Alex Roy', compteId, resultat: { participants: [], gagnants: [] } });
  const fini = new Error('annulation');
  await assert.rejects(prisma.$transaction(async tx => {
    const s = await tx.sanction.create({ data: { employeId: 999999, note: 'zz', compteId: MOI, auteurNom: 'Alex Roy' } });
    const c = await tx.commande.create({ data: { nom: 'zz-test', reception: 'retrait', origine: 'en_ligne', sousTotal: 0, livraison: 0, total: 0, lignes: [], journal: [{ le, texte: 'Prête · Alex Roy', compteId: MOI }] } });
    const t = await tx.tombola.create({ data: { nom: 'zz-test', publique: true, lots: [], dateTirage: new Date(), tiragesAnnules: [annulation(MOI), annulation(AUTRE)] as never } });
    await entreprise.avantSuppressionCompte!(MOI, tx);
    assert.equal((await tx.sanction.findUniqueOrThrow({ where: { id: s.id } })).auteurNom, '');
    assert.equal(((await tx.commande.findUniqueOrThrow({ where: { id: c.id } })).journal as { texte: string }[])[0]!.texte, 'Prête · un compte supprimé');
    assert.deepEqual(((await tx.tombola.findUniqueOrThrow({ where: { id: t.id } })).tiragesAnnules as TirageAnnule[]).map(a => a.par), ['un compte supprimé', 'Alex Roy']);
    throw fini;
  }, { timeout: 20000 }), e => e === fini);
});
