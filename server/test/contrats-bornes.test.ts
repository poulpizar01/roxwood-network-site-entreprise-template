// ENTREPRISE — date de début d'un contrat bornée vers le passé (contrats.ts, lireChamps) : au-delà, des centaines de
// milliers d'échéances. Seuls des refus sont essayés : rien n'est écrit en base.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import '../src/entreprise/index.js';   // d'abord : charge les routes dans l'ordre voulu (sinon dépendance circulaire)
import { prisma } from '../src/socle/db.js';
import { creerContrat } from '../src/entreprise/contrats.js';
import { jourParis, versDate, versJour } from '../src/entreprise/texte.js';

after(() => prisma.$disconnect());

test('date de début à plus de 10 ans dans le passé : refusée avant toute écriture', async () => {
  const donnees = { partenaire: 'zz-test bornes', partie: 'client', montant: 100, periodicite: 'journalier' };
  const limite = versJour(new Date(versDate(jourParis()).getTime() - 3661 * 864e5));
  for (const dateDebut of ['1026-01-01', '1926-01-01', limite])
    await assert.rejects(creerContrat({ ...donnees, dateDebut }, 0), /plus de 10 ans/);
});
