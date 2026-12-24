// ENTREPRISE — ce que les bots de l'entreprise feraient dans le faux Discord du développement (DISCORD_BOT_TOKEN=simulation,
// socle/discord-simulation.ts) : un ticket par employé relié à Discord (agenda : événement créé pour quelqu'un d'autre),
// et des prises / fins de service inventées, envoyées comme le bot entreprise le fait (événement monitoring.duty, même
// forme que le vrai), pour voir vivre l'indicateur « En service ». Ne tourne qu'avec la simulation.
import { config } from '../socle/config.js';
import { prisma } from '../socle/db.js';
import { ajouterPersonnesSimulees } from '../socle/discord-simulation.js';
import { moduleActif } from './modules.js';
import { recevoirDuty } from './services.js';
import { recevoirMouvement } from './stock-reception.js';

const employes = async () => (await prisma.employe.findMany({ where: { statut: 'actif', discordId: { not: null } }, select: { discordId: true, prenom: true, nom: true } }))
  .filter(e => /^\d{15,21}$/.test(e.discordId!)).map(e => ({ discordId: e.discordId!, nom: `${e.prenom} ${e.nom}` }));

// un événement « monitoring.duty » tel que le bot l'envoie (champs du journal FiveM + parsed.direction)
const duty = (e: { discordId: string; nom: string }, direction: 'in' | 'out', quand = new Date()) => recevoirDuty({
  guildId: config.discord.guildId, eventType: 'monitoring.duty', sentAt: quand.toISOString(),
  payload: { playerDiscord: e.discordId, playerName: e.nom, jobId: 'simulation', description: `${direction === 'in' ? 'prise' : 'fin'} de service (simulation)`, parsed: { direction } },
});

// Faux coffres (module « stock ») : un mouvement tel que le bot 1.2 l'envoie. L'ID de message contient son heure, comme sur
// Discord ; le numéro de suite reprend celui que le site a déjà reçu (saut : un mouvement perdu, pour voir l'alerte).
const COFFRES = [{ numero: 'sim-1' }, { numero: 'sim-2' }, { salonId: '700000000000000001' }, { salonId: '700000000000000002' }];
const OBJETS = ['Kit de réparation', 'Bidon d’essence', 'Menu poulet', 'Carton', 'Argent', 'Lampe torche'];
const hasard = <T>(l: T[]): T => l[Math.floor(Math.random() * l.length)];
let rangMessage = 0;
async function mouvementCoffre(personnage: string, quand: number, saut = 0): Promise<void> {
  const k = hasard(COFFRES), objet = hasard(OBJETS), messageId = String(((BigInt(quand) - 1420070400000n) << 22n) + BigInt(++rangMessage % 4096));
  const connu = await prisma.coffreStock.findUnique({ where: k.numero ? { numero: k.numero } : { salonId: k.salonId! }, select: { derniereSuite: true } });
  await recevoirMouvement({ guildId: config.discord.guildId, eventType: 'monitoring.storage', sentAt: new Date().toISOString(), payload: { description: 'mouvement (simulation)', mouvement: {
    version: 1, etat: 'reconnu', salonId: k.salonId ?? '700000000000000000', coffre: k.numero ? { type: 'entreprise', numero: k.numero, position: null } : { type: 'supplementaire' },
    objet: { nom: objet, cle: null, serie: null }, sens: Math.random() < 0.6 ? 'entree' : 'sortie', quantite: Math.ceil(Math.random() * (objet === 'Argent' ? 50_000 : 12)),
    auteur: { discordId: null, personnage }, date: new Date(quand).toISOString(), dateSource: 'log', messageId, embedIndex: 0, suite: (connu?.derniereSuite ?? 0) + 1 + saut } } });
}

// toutes les 2 minutes, une personne prend ou quitte son service ; au démarrage, la moitié de l'équipe pas encore en
// service le prend, avec des heures étalées sur la dernière heure et demie
export function simulerBotsDiscord(): void {
  if (!config.discord.simulation) return;
  ajouterPersonnesSimulees(employes);
  let premier = true, premierStock = true;
  const tic = async () => {
    try {
      const liste = await employes();
      if (moduleActif('stock')) {
        const vide = premierStock && !(await prisma.coffreStock.count());   // base neuve : une journée de mouvements, dont un perdu
        premierStock = false;
        for (let i = vide ? 60 : 1; i > 0; i--) await mouvementCoffre(hasard(liste)?.nom ?? 'Camille Durand', Date.now() - (i - 1) * 20 * 60_000, vide && i === 30 ? 1 : 0);
      }
      if (!liste.length) return;
      const ouverts = new Set((await prisma.service.findMany({ where: { fin: null }, select: { discordId: true } })).map(x => x.discordId));
      if (premier) {
        premier = false;
        const libres = liste.filter(e => !ouverts.has(e.discordId)).slice(0, Math.ceil(liste.length / 2));
        for (const [i, e] of libres.entries()) await duty(e, 'in', new Date(Date.now() - (90 - i * 15) * 60_000));
        return;
      }
      const e = liste[Math.floor(Math.random() * liste.length)];
      await duty(e, ouverts.has(e.discordId) ? 'out' : 'in');
    } catch (err) { console.error('[discord simulé]', err); }
  };
  setTimeout(tic, 10_000).unref();
  setInterval(tic, 120_000).unref();
}
