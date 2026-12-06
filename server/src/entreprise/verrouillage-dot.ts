// ENTREPRISE — verrouillage automatique de la déclaration DOT : si personne n'a cliqué « Valider la déclaration »
// avant la fin de sa semaine, elle est figée seule (sans compte associé) après la clôture de 16 h du lundi suivant, une
// fois ses services fermés (au plus tard mercredi 23 h 59, stats/verrouillage.ts) — pour que l'historique ne reste pas
// modifiable faute d'y avoir pensé. Il prolonge ce qui est verrouillé : une semaine
// ancienne restée ouverte avant la dernière validation à la main n'est jamais figée toute seule (la valider à la main).
import { prisma } from '../socle/db.js';
import { construireEtVerrouiller, estVerrouillee, semaineCourante } from './dot.js';
import { servicesEnSuspensSemaine } from './services.js';
import { decisionVerrouAuto, semainesARattraper } from './stats/verrouillage.js';

const HEURE = 3600e3;

// une panne de plusieurs jours à cheval sur un changement de semaine se rattrape : on fige les semaines terminées qui
// suivent la dernière verrouillée, jamais celles d'avant (limite de 52 par passage)
async function verrouillerSiOubliee(): Promise<void> {
  const derniere = await prisma.declarationDot.findFirst({ orderBy: { semaine: 'desc' }, select: { semaine: true } });
  for (const semaine of semainesARattraper(semaineCourante(), derniere ? derniere.semaine.toISOString().slice(0, 10) : null)) {
    if (await estVerrouillee(semaine)) continue;
    // pas avant la clôture de 16 h du lundi, ni tant qu'un service de la semaine est ouvert (jusqu'à mercredi 23 h 59) ;
    // les semaines se figent dans l'ordre : une semaine en attente retient les suivantes
    if (decisionVerrouAuto(semaine, new Date(), (await servicesEnSuspensSemaine(semaine)).ouverts) === 'attendre') return;
    await construireEtVerrouiller(semaine, null, 'auto');
    console.log(`[dot] déclaration de la semaine du ${semaine} verrouillée automatiquement`);
  }
}

// au démarrage puis chaque heure (une semaine en attente d'un service ouvert se reprend à l'heure suivante) ; unref : ce minuteur ne retient pas l'arrêt du serveur
export function planifierVerrouillageDot(): void {
  const run = () => verrouillerSiOubliee().catch(e => console.error('[dot] verrouillage automatique', e));
  run();
  setInterval(run, HEURE).unref();
}
