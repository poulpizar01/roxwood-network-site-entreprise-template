// ENTREPRISE — membres en service, reçus du bot Discord entreprise : événement « monitoring.duty » (journaux FiveM de
// prise et de fin de service, lus par le bot ; abonnement à créer dans son panneau Monitoring, docs/webhooks.md). Le
// site ne lit aucun salon. Une ligne par service :
//   - prise : nouvelle ligne ouverte ; une prise précédente de la même personne restée ouverte est fermée à l'heure de
//     la nouvelle (« debut_en_double ») ;
//   - fin : ferme le service ouvert de la personne (ou remplace une clôture automatique) ; sans service, une ligne est
//     créée à l'heure de la fin (« fin_sans_debut »), complétée si sa prise arrive ensuite ;
//   - reçus dans le désordre (le bot rejoue ses envois en échec après une coupure) : chaque événement reprend sa place ;
//   - service jamais fermé : fermé à 16 h, heure de Paris (« cloture_auto », voir cloturerServicesOublies) ; une vraie
//     fin reçue plus tard, ou une fin saisie à la main (terminerMonService/terminerServiceDe), la remplace ;
//   - même événement renvoyé par le bot : sans effet (identifiant tiré de la personne et de l'heure).
// Seuls les événements signés du bot arrivent ici (socle/routes/webhooks.ts) ; leur contenu est revérifié (services-duty.ts).
import type { EvenementBot } from '../socle/contrat.js';
import type { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../socle/db.js';
import { parisVersDate } from './agenda-regles.js';
import { Refus } from './refus.js';
import { consignerHistorique, nomComplet, verifierHierarchie } from './rh.js';
import { lireDuty, normaliser, type EvenementDuty } from './services-duty.js';
import { debutSemaineParis, finSemaineParis, jourParis, versDate, versJour } from './texte.js';
import { semaineDe, verrouSemaine } from './verrou-semaine.js';
import type { Compte, Employe } from '../generated/prisma/client.js';

type Fiche = { id: number; prenom: string; nom: string; discordId: string | null };
// Repli par « Prénom Nom » quand aucune fiche ne porte l'ID Discord (même règle que ficheParNom de run.ts : une seule
// fiche active qui correspond, sinon personne) ; une fiche reliée à un AUTRE compte Discord n'est jamais la bonne
export function trouverFiche(employes: (Fiche & { statut?: string })[], ev: EvenementDuty): Fiche | null {
  const nom = normaliser(ev.nom);
  if (!nom) return null;
  const f = employes.filter(e => e.statut === 'actif' && !e.discordId && normaliser(`${e.prenom} ${e.nom}`) === nom);
  return f.length === 1 ? f[0]! : null;
}

// Fiche trouvée par le seul nom en jeu : ses heures seront payées alors que rien ne la relie au compte Discord du journal.
// Noté dans son historique, une fois par compte, pour que RH le vérifie.
async function consignerParNom(tx: Prisma.TransactionClient, fiche: Fiche | null, discordId: string): Promise<void> {
  if (!fiche || fiche.discordId === discordId) return;
  const texte = `Service rattaché à cette fiche d’après le seul nom en jeu (compte Discord ${discordId}) : vérifiez, puis renseignez l’ID Discord de la fiche.`;
  if (await tx.historiqueEmploye.count({ where: { employeId: fiche.id, texte } })) return;
  await consignerHistorique(tx, fiche.id, 'Bot Discord', [{ type: 'service', texte }]);
}

// Le bot rejoue ses envois en échec dans le désordre (après une coupure du site) : chaque événement est remis à sa place
// dans le temps, quel que soit l'ordre d'arrivée.
async function enregistrer(ev: EvenementDuty, fiche: Fiche | null): Promise<void> {
  // 120 caractères au plus (colonne employe_nom) : prénom et nom de la fiche en font jusqu'à 121
  const nom = (fiche ? `${fiche.prenom} ${fiche.nom}`.trim() : ev.nom).slice(0, 120);
  const personne = { discordId: ev.discordId };
  await prisma.$transaction(async tx => {
    // services que l'événement peut modifier : ils peuvent appartenir à une semaine antérieure à la sienne
    // la ligne « fin sans début » que complète une prise arrivée après sa fin
    const sansDebut = () => tx.service.findFirst({ where: { ...personne, anomalie: 'fin_sans_debut', fin: { gte: ev.instant } }, orderBy: { fin: 'asc' } });
    // services commencés avant la prise et restés ouverts (ou fermés par une prise plus tardive)
    const restesOuverts = () => tx.service.findMany({ where: { ...personne, debut: { lt: ev.instant }, OR: [{ fin: null }, { finSource: 'doublon', fin: { gt: ev.instant } }] } });
    // le dernier service commencé avant la fin
    const precedent = async () => await tx.service.findFirst({ where: { ...personne, debut: { lt: ev.instant } }, orderBy: { debut: 'desc' } })
      ?? await tx.service.findFirst({ where: { ...personne, debut: ev.instant } });
    const vises = ev.sens === 'debut' ? [await sansDebut(), ...await restesOuverts()] : [await precedent()];
    // verrous dans l'ordre des semaines (comme exigerSemainesOuvertes : pas d'interblocage), puis les services sont relus
    for (const s of [...new Set([ev.instant, ...vises.flatMap(v => v ? [v.debut] : [])].map(semaineDe))].sort()) await verrouSemaine(tx, s);
    // semaine figée par la DOT : rien n'y est écrit (journalisé, sans erreur : le bot ne réessaie pas)
    const figee = async (instant: Date) => {
      const oui = await verrouSemaine(tx, semaineDe(instant));
      if (oui) console.warn('[services] événement monitoring.duty : service d’une semaine verrouillée laissé tel quel');
      return oui;
    };
    if (await figee(ev.instant)) return;
    if (ev.sens === 'debut') {
      if (await tx.service.findUnique({ where: { serviceId: ev.serviceId } })) return;   // déjà reçu
      // sa fin est déjà arrivée (reçue avant elle) : la ligne « fin sans début » est complétée, pas de service fantôme
      const orpheline = await sansDebut();
      if (orpheline && !await tx.service.count({ where: { ...personne, debut: { gte: ev.instant, lt: orpheline.debut } } }) && !await figee(orpheline.debut)) {
        await tx.service.update({ where: { id: orpheline.id }, data: { serviceId: ev.serviceId, debut: ev.instant, anomalie: '' } });
        return;
      }
      // un service commencé avant et resté ouvert (ou fermé par une prise plus tardive) s'arrête à cette prise
      const aFermer: number[] = [];
      for (const s of await restesOuverts()) if (!await figee(s.debut)) aFermer.push(s.id);
      await tx.service.updateMany({
        where: { id: { in: aFermer } },
        data: { fin: ev.instant, causeFin: 'Nouvelle prise de service sans fin', finSource: 'doublon', anomalie: 'debut_en_double' },
      });
      // une prise plus tardive est déjà arrivée : ce service s'arrête au plus tard à elle (une vraie fin reçue ensuite corrige)
      const suivante = await tx.service.findFirst({ where: { ...personne, debut: { gt: ev.instant } }, orderBy: { debut: 'asc' } });
      await consignerParNom(tx, fiche, ev.discordId);
      await tx.service.create({
        data: {
          serviceId: ev.serviceId, employeNom: nom, discordId: ev.discordId, employeId: fiche?.id ?? null, debut: ev.instant,
          ...(suivante && { fin: suivante.debut, causeFin: 'Nouvelle prise de service sans fin', finSource: 'doublon', anomalie: 'debut_en_double' }),
        },
      });
      return;
    }
    // fin : le dernier service commencé avant elle, s'il est encore ouvert, fermé automatiquement, à la main, ou
    // provisoirement par une prise plus tardive (la vraie fin l'emporte). À la main : une heure après au plus, sinon
    // c'est la fin d'un service suivant dont la prise manque, qui allongerait celui-ci d'autant d'heures payées
    // (un service commencé exactement à cet instant n'est repris que s'il n'y en a pas d'autre avant : fin et prise
    // simultanées reçues dans le désordre ne ferment pas la nouvelle prise à 0 min)
    const dernier = await precedent();
    if (dernier && (!dernier.fin || dernier.finSource === 'auto'
      || (dernier.finSource === 'manuel' && ev.instant.getTime() - dernier.fin.getTime() <= 3600e3) || (dernier.finSource === 'doublon' && dernier.fin >= ev.instant))) {
      if (await figee(dernier.debut)) return;   // ni modifié, ni doublé d'une « fin sans début »
      await tx.service.update({ where: { id: dernier.id }, data: { fin: ev.instant, causeFin: 'Fin de service', finSource: 'bot', anomalie: '' } });
      return;
    }
    if (await tx.service.findFirst({ where: { ...personne, fin: ev.instant, finSource: 'bot' } })) return;   // même fin renvoyée
    await consignerParNom(tx, fiche, ev.discordId);
    await tx.service.create({ data: { serviceId: `${ev.serviceId}-fin`, employeNom: nom, discordId: ev.discordId, employeId: fiche?.id ?? null, debut: ev.instant, fin: ev.instant, causeFin: 'Fin de service', finSource: 'bot', anomalie: 'fin_sans_debut' } });
  });
}

// traitement de l'événement du bot (entreprise.webhooks['monitoring.duty']) : une forme inattendue est ignorée (la
// renvoyer ne la rendrait pas valide) ; une erreur de base remonte, le bot réessaiera
export async function recevoirDuty(e: EvenementBot): Promise<void> {
  const ev = lireDuty(e.payload, e.sentAt);
  // forme inattendue : ignorée (la renvoyer ne la rendrait pas valide), mais consignée — si le bot change de format,
  // c'est la seule trace qui le dira
  if (!ev) { console.warn('[services] événement monitoring.duty ignoré : forme inattendue', e.payload && typeof e.payload === 'object' ? Object.keys(e.payload) : typeof e.payload); return; }   // clés seulement : les valeurs portent des pseudos et des ID Discord
  // cas courant (le bot connaît l'ID Discord) : une seule ligne lue plutôt que toute la table ; repli par nom
  // seulement si aucune fiche ne porte encore cet identifiant
  let fiche: Fiche | null = await prisma.employe.findFirst({ where: { discordId: ev.discordId, statut: 'actif' }, select: { id: true, prenom: true, nom: true, discordId: true } });
  if (!fiche) {
    const employes = await prisma.employe.findMany({ where: { statut: 'actif' }, select: { id: true, prenom: true, nom: true, discordId: true, statut: true } });
    fiche = trouverFiche(employes, ev);
  }
  await enregistrer(ev, fiche);
  // dernier événement reçu : affiché dans Paramètres (preuve que l'abonnement fonctionne)
  await prisma.serviceEtat.upsert({ where: { id: 1 }, create: { id: 1, derniereLecture: new Date(), nbReconnus: 1 }, update: { derniereLecture: new Date(), nbReconnus: { increment: 1 } } });
}

// dernière échéance de 16 h (heure de Paris) déjà passée : aujourd'hui si 16 h est déjà sonné, hier sinon — un
// service pris avant 16 h et resté ouvert, ou pris après 16 h et resté ouvert jusqu'au 16 h suivant, s'arrête à elle
export function limiteCloture16h(maintenant: Date): Date {
  const jour = jourParis(maintenant), borne = parisVersDate(jour, '16:00');
  if (borne <= maintenant) return borne;
  return parisVersDate(versJour(new Date(versDate(jour).getTime() - 24 * 3600e3)), '16:00');
}

// services encore ouverts à la dernière échéance de 16 h : fermés à cette heure-là (chaque ligne a la même fin : une
// seule requête, plutôt qu'un aller-retour par service ouvert)
export async function cloturerServicesOublies(maintenant = new Date()): Promise<number> {
  const limite = limiteCloture16h(maintenant);
  return await prisma.$executeRaw`
    UPDATE services SET fin = ${limite}, cause_fin = 'Clôture automatique (16 h)', fin_source = 'auto', anomalie = 'cloture_auto', maj_le = now()
    WHERE fin IS NULL AND debut < ${limite}
  `;
}

// clôture des services oubliés, chaque minute (la requête ne fait rien hors de l'échéance de 16 h : debut < limite
// n'est vrai qu'une fois 16 h passé pour la ligne concernée)
export function planifierServices(): void {
  const run = () => cloturerServicesOublies().catch(e => console.error('[services]', e));
  setTimeout(run, 30_000).unref();
  setInterval(run, 60_000).unref();
}

// terminer un service ouvert à la main (fin normale, pas une anomalie : comptée dans la paie comme une fin reçue du
// bot) — depuis son profil (soi-même, par ID Discord) ou depuis une fiche RH (un supérieur, pour quelqu'un d'autre).
// Sous le verrou de la semaine du début : un service commencé dans une semaine figée ne se ferme pas (la fin, datée
// d'aujourd'hui, changerait ses heures après la photo figée de la DOT).
async function terminerServiceOuvert(critere: { discordId: string } | { employeId: number }, cause: string): Promise<void> {
  await prisma.$transaction(async tx => {
    const service = await tx.service.findFirst({ where: { ...critere, fin: null }, orderBy: { debut: 'desc' } });
    if (!service) throw new Refus('Aucun service en cours.', 404);
    if (await verrouSemaine(tx, semaineDe(service.debut))) throw new Refus(SEMAINE_FIGEE, 409);
    await tx.service.update({ where: { id: service.id }, data: { fin: new Date(), causeFin: cause, finSource: 'manuel', anomalie: '' } });
  });
}

export const terminerMonService = (discordId: string): Promise<void> =>
  terminerServiceOuvert({ discordId }, 'Service terminé depuis le profil');

export const terminerServiceDe = (employeId: number): Promise<void> =>
  terminerServiceOuvert({ employeId }, 'Service terminé par les ressources humaines');

// ---------- heures de la semaine, pour la paie à l'heure (DOT, dot.ts) ----------
// Seuls les services sans anomalie comptent : une anomalie non traitée (RH/Services) exclut ses heures tant qu'elle
// n'a pas été corrigée (l'anomalie disparaît alors) ou ignorée (traite = true : ses heures restent exclues).
export async function heuresServiceSemaine(iso?: string): Promise<Map<number, number>> {
  const debut = debutSemaineParis(iso);
  const fin = finSemaineParis(debut);
  const lignes = await prisma.service.findMany({
    where: { employeId: { not: null }, anomalie: '', fin: { not: null }, debut: { gte: debut, lt: fin } },
    select: { employeId: true, debut: true, fin: true },
  });
  const minutes = new Map<number, number>();
  for (const l of lignes) {
    const id = l.employeId as number;
    minutes.set(id, (minutes.get(id) ?? 0) + Math.round((l.fin!.getTime() - l.debut.getTime()) / 60000));
  }
  return minutes;
}

// ---------- temps en service d'une semaine, pour la page Quota ----------
// minutes : celles de la paie (heuresServiceSemaine, mêmes règles) ; aTraiter : anomalies non traitées de la semaine,
// dont les heures manquent encore au total ; enService : service ouvert en ce moment (quelle que soit la semaine vue).
export async function tempsServiceSemaine(iso?: string) {
  const debut = debutSemaineParis(iso);
  const fin = finSemaineParis(debut);
  const [minutes, anomalies, ouverts] = await Promise.all([
    heuresServiceSemaine(iso),
    prisma.service.groupBy({ by: ['employeId'], where: { employeId: { not: null }, anomalie: { not: '' }, traite: false, debut: { gte: debut, lt: fin } }, _count: { _all: true } }),
    prisma.service.findMany({ where: { employeId: { not: null }, fin: null }, select: { employeId: true } }),
  ]);
  return {
    minutes,
    aTraiter: new Map(anomalies.map(a => [a.employeId as number, a._count._all])),
    enService: new Set(ouverts.map(o => o.employeId as number)),
  };
}

// Services de la semaine qui ne comptent pas (encore) dans les heures payées : un service encore ouvert ou en
// anomalie. Prévenu avant de valider la déclaration DOT, qui fige les heures telles qu'elles sont alors.
export async function servicesEnSuspensSemaine(iso?: string): Promise<{ ouverts: number; anomalies: number }> {
  const debut = debutSemaineParis(iso);
  const fin = finSemaineParis(debut);
  const [ouverts, anomalies] = await Promise.all([
    prisma.service.count({ where: { employeId: { not: null }, fin: null, debut: { gte: debut, lt: fin } } }),
    prisma.service.count({ where: { employeId: { not: null }, fin: { not: null }, anomalie: { not: '' }, debut: { gte: debut, lt: fin } } }),
  ]);
  return { ouverts, anomalies };
}

// ---------- anomalies à traiter (RH/Services) ----------
export async function anomaliesATraiter() {
  const lignes = await prisma.service.findMany({ where: { anomalie: { not: '' }, traite: false }, orderBy: { debut: 'desc' }, take: 200 });
  const fiches = new Map((await prisma.employe.findMany({
    where: { id: { in: lignes.map(l => l.employeId).filter((x): x is number => x !== null) } },
  })).map(e => [e.id, e]));
  return lignes.map(l => ({
    id: l.id,
    employeNom: l.employeId && fiches.get(l.employeId) ? nomComplet(fiches.get(l.employeId)!) : l.employeNom,
    debut: l.debut, fin: l.fin, causeFin: l.causeFin, anomalie: l.anomalie,
  }));
}

const RE_JOUR = /^\d{4}-\d{2}-\d{2}$/, RE_HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Anomalie ciblée par une correction ou un « ignorer » : seulement un service en anomalie, de la fiche (employeId, sinon ID Discord)
// d'un grade sous celui de l'acteur, jamais la sienne (le propriétaire fait exception, comme partout dans RH) ; sinon un
// compte rh-modifier réécrirait ses propres heures, donc sa paie, ou celles d'un supérieur.
// Pure (testée) : les contrôles d'hiérarchie sur la fiche visée. Une fiche sans ID Discord ne permet pas de savoir si c'est
// celle de l'acteur : seul le propriétaire (et le super-admin) agit alors, il faut d'abord la relier à son compte.
export function verifierAnomalieAgissable(acteur: Compte, service: { employeId: number | null; discordId: string | null }, fiche: Employe | null): void {
  if (fiche) {
    if (!fiche.discordId && !acteur.proprietaire) throw new Refus('Reliez d’abord la fiche à son compte Discord.', 409);
    verifierHierarchie(acteur, fiche);
  }
  // le service porte l'ID Discord de la personne même quand sa fiche (trouvée par nom) ne le porte pas encore
  if (!acteur.proprietaire && service.discordId && service.discordId === acteur.discordId) throw new Refus('Vos propres heures sont réglées par un supérieur.', 403);
}
async function anomaliePermise(id: number, acteur: Compte, inclureTraitees = true) {
  const service = await prisma.service.findFirst({ where: { id, anomalie: { not: '' }, ...(inclureTraitees ? {} : { traite: false }) } });
  if (!service) throw new Refus(inclureTraitees ? 'Anomalie introuvable.' : 'Anomalie introuvable ou déjà traitée.', 404);
  const fiche = service.employeId ? await prisma.employe.findUnique({ where: { id: service.employeId } })
    : service.discordId ? await prisma.employe.findFirst({ where: { discordId: service.discordId } }) : null;
  verifierAnomalieAgissable(acteur, service, fiche);
  return service;
}
const SEMAINE_FIGEE = 'La déclaration DOT de la semaine de ce service est verrouillée : il ne peut plus être modifié.';

// Pure (testée) : deux plages de service se recoupent-elles ? Un service encore ouvert (fin null) court sans limite ;
// deux plages qui se touchent seulement (fin = début de l'autre) ne se recoupent pas.
export const seChevauchent = (a: { debut: Date; fin: Date | null }, b: { debut: Date; fin: Date | null }): boolean =>
  a.debut < (b.fin ?? new Date(8.64e15)) && b.debut < (a.fin ?? new Date(8.64e15));

// corriger : nouvelles heures de début et de fin (même jour, heure de Paris, dans la semaine d'origine du service),
// l'anomalie disparaît (comptée dans la paie dès la semaine suivante)
export async function corrigerService(id: number, jour: string, heureDebut: string, heureFin: string, acteur: Compte): Promise<void> {
  if (!RE_JOUR.test(jour)) throw new Refus('Date invalide.');
  if (!RE_HEURE.test(heureDebut) || !RE_HEURE.test(heureFin)) throw new Refus('Heure invalide : attendue au format 14:30.');
  const debut = parisVersDate(jour, heureDebut), fin = parisVersDate(jour, heureFin);
  if (fin <= debut) throw new Refus('La fin doit être après le début.');
  if (fin > new Date()) throw new Refus('Les heures corrigées ne peuvent pas être dans le futur.'); // sinon : heures payées sans avoir été travaillées
  const service = await anomaliePermise(id, acteur);
  const semaine = semaineDe(service.debut);
  if (semaineDe(debut) !== semaine) throw new Refus('Le jour choisi sort de la semaine du service : une correction reste dans sa semaine.');
  await prisma.$transaction(async tx => {
    if (await verrouSemaine(tx, semaine)) throw new Refus(SEMAINE_FIGEE, 409);
    // heures corrigées qui recoupent un autre service de la même personne : ces heures seraient payées deux fois
    // (seuls comptent ceux sans anomalie : un service en anomalie n'est pas payé, il ne bloque pas la correction)
    const personne = [...(service.discordId ? [{ discordId: service.discordId }] : []), ...(service.employeId ? [{ employeId: service.employeId }] : [])];
    if (personne.length) {
      const autres = await tx.service.findMany({ where: { id: { not: id }, anomalie: '', OR: personne, debut: { lt: fin }, AND: [{ OR: [{ fin: null }, { fin: { gt: debut } }] }] }, select: { debut: true, fin: true } });
      if (autres.some(a => seChevauchent({ debut, fin }, a))) throw new Refus('Ces heures recoupent un autre service de la même personne : ajustez-les pour qu’elles ne se chevauchent pas.', 409);
    }
    const { count } = await tx.service.updateMany({
      where: { id, anomalie: { not: '' } }, data: { debut, fin, anomalie: '', causeFin: 'Corrigé dans Ressources humaines', finSource: 'bot' },
    });
    if (!count) throw new Refus('Service introuvable.', 404);
  });
}

// ignorer : l'anomalie ne remonte plus dans la liste à traiter, mais ses heures restent exclues de la paie
export async function ignorerAnomalie(id: number, acteur: Compte): Promise<void> {
  const service = await anomaliePermise(id, acteur, false);
  await prisma.$transaction(async tx => {
    if (await verrouSemaine(tx, semaineDe(service.debut))) throw new Refus(SEMAINE_FIGEE, 409);
    const { count } = await tx.service.updateMany({ where: { id, anomalie: { not: '' }, traite: false }, data: { traite: true } });
    if (!count) throw new Refus('Anomalie introuvable ou déjà traitée.', 404);
  });
}
