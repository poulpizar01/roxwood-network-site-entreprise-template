// ENTREPRISE — ventes d'objets en jeu (« runs »), reçues du bot Discord entreprise : événement monitoring.sale, un
// message par vente annoncée dans le salon de monitoring (docs/webhooks.md). Rattachée à la fiche RH du vendeur quand elle
// existe : par ID Discord, sinon (le log de vente n'en porte pas) par le nom du personnage cité dans la description ; sans
// fiche, gardée telle quelle (pas de fiche créée automatiquement).
// Idempotence : le socle écarte un envoi déjà traité, mais pas la reprise d'un envoi dont le marquage « traité » a échoué ;
// idBot (empreinte du log, comme monitoring.invoice) l'assure ici — jobId n'identifie que le métier en jeu du vendeur.
import crypto from 'node:crypto';
import { Prisma, type Employe } from '../generated/prisma/client.js';
import type { EvenementBot } from '../socle/contrat.js';
import { prisma } from '../socle/db.js';
import { gradeDe, tousLesGrades } from '../socle/droits.js';
import { nomComplet } from './rh.js';
import { normaliser } from './services-duty.js';
import { debutSemaineParis, finSemaineParis, instantLogBot, jourDeSemaineParis, texteBorne as texte } from './texte.js';
import { objectifEquipe, produitDeLItem, produitsRun, resumeVentes, runsComptes, verrouProduits } from './ventes.js';
import { semaineDe, verrouSemaine } from './verrou-semaine.js';

const entier = (v: unknown): number => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };

// « Prénom Nom » d'une seule fiche active (accents et casse ignorés) ; deux homonymes ne créditent personne
async function ficheParNom(nom: string) {
  const cible = normaliser(nom);
  if (!cible) return null;
  const fiches = (await prisma.employe.findMany({ where: { statut: 'actif' } })).filter(f => normaliser(`${f.prenom} ${f.nom}`) === cible);
  return fiches.length === 1 ? fiches[0]! : null;
}

// Clé d'idempotence d'une vente. Le bot récent joint messageId + embedIndex (identité stable du log) : clé « v2 », qui distingue
// deux ventes identiques à la même seconde. Sans eux (ancien bot), clé d'avant (heure du log, vendeur, métier, description).
// `anciens` : clés d'une ligne déjà enregistrée avant la mise à jour, pour qu'un rejeu de celle-ci ne soit pas compté deux fois ;
// une ligne v2 n'écrit jamais de clé v1, donc deux ventes identiques reçues par le bot récent ne se bloquent pas entre elles.
export function clesRun(p: Record<string, unknown>, sentAt: unknown, log: Date, discordId: string): { idBot: string; anciens: string[] } {
  const h = (v: string) => 'run-' + crypto.createHash('sha256').update(v).digest('hex').slice(0, 40);
  const v1 = h(JSON.stringify([log.toISOString(), discordId, p.jobId, p.description]));
  const sentAncien = h([sentAt, discordId, (p.parsed as Record<string, unknown>)?.quantity, (p.parsed as Record<string, unknown>)?.totalPrice, p.jobId, p.logTimestamp, p.description].map(v => String(v ?? '')).join('|'));
  const msg = String(p.messageId ?? ''), rang = p.embedIndex;
  if (/^\d{15,22}$/.test(msg) && typeof rang === 'number' && Number.isInteger(rang) && rang >= 0 && rang <= 100) {
    return { idBot: h(JSON.stringify(['v2', msg, rang])), anciens: [v1, sentAncien] };
  }
  return { idBot: v1, anciens: sentAncien !== v1 ? [sentAncien] : [] };
}

export async function recevoirRun(e: EvenementBot): Promise<void> {
  const p = e.payload as Record<string, unknown> | null;
  const parsed = p?.parsed as Record<string, unknown> | null | undefined;
  // forme inattendue : ignorée (la renvoyer ne la rendrait pas valide), mais consignée — si le bot change de format,
  // c'est la seule trace qui le dira
  if (!p || typeof p !== 'object' || !parsed || typeof parsed !== 'object') {
    // seules les clés sont journalisées : la valeur peut porter des données personnelles (pseudo, description)
    console.warn('[run] événement monitoring.sale ignoré : forme inattendue', p && typeof p === 'object' ? Object.keys(p) : typeof p);
    return;
  }
  const discordId = texte(p.playerDiscord, 22);
  const vendeur = texte(parsed.sellerName, 120);
  const nom = (texte(p.playerName, 120) || vendeur).replace(/[`*_<>@]/g, '');
  // l'ID Discord d'une fiche ACTIVE fait foi quand le log le porte (il ne le porte normalement pas) ; sinon, ou s'il ne désigne
  // aucune fiche active, le nom du personnage. Une fiche inactive n'est jamais créditée. Le pseudo (playerName), modifiable, ne
  // sert jamais au rattachement.
  const parDiscord = /^\d{15,22}$/.test(discordId) ? await prisma.employe.findFirst({ where: { discordId, statut: 'actif' } }) : null;
  const employe = parDiscord ?? await ficheParNom(vendeur);
  // valeurs hors bornes (colonnes entières) ou sans sens : donnée invalide, ignorée — un 500 ferait réessayer le bot dix fois pour rien
  const quantite = entier(parsed.quantity), totalPrice = entier(parsed.totalPrice), companyShare = entier(parsed.companyShare);
  if ([quantite, totalPrice, companyShare].some(n => n < 0 || n > 2_147_483_647) || quantite === 0) {
    console.warn('[run] événement monitoring.sale ignoré : quantité ou montant invalide');
    return;
  }
  // Le log conserve son identité si le bot le renvoie à une autre heure : le dédoublonnage ne repose que sur logTimestamp
  // (docs/webhooks.md : le bot rejoue ses ventes avec un nouveau sentAt). Sans lui, la vente serait comptée deux fois au
  // rejeu : ignorée et journalisée, sans erreur (le bot ne doit pas réessayer).
  const log = typeof p.logTimestamp === 'string' ? new Date(p.logTimestamp) : null;
  if (!log || Number.isNaN(log.getTime())) { console.warn('[run] événement monitoring.sale ignoré : logTimestamp absent ou illisible'); return; }
  // empreinte : l'ID tel qu'avant `texteBorne`, pour que les logs déjà reçus gardent leur clé à l'octet près
  const { idBot, anciens } = clesRun(p, e.sentAt, log, String(p.playerDiscord ?? '').trim().slice(0, 22));
  for (const ancien of anciens) if (await prisma.run.findUnique({ where: { idBot: ancien }, select: { id: true } })) return;
  const creeLe = instantLogBot(p, e.sentAt);
  // semaine verrouillée par la DOT : la vente est abandonnée, ni ajoutée à cette semaine ni déplacée dans une autre
  // (un 500 ferait réessayer le bot pour rien) ; contrôle refait sous le verrou de la semaine (verrou-semaine.ts)
  const enregistree = await prisma.$transaction(async tx => {
    await verrouProduits(tx);
    if (await verrouSemaine(tx, semaineDe(creeLe))) return false;
    const item = texte(parsed.itemLabel, 120), produit = produitDeLItem(await produitsRun(tx), item);
    await tx.run.create({
      data: {
        produitId: produit?.id ?? null, horsQuota: produit ? !produit.compte : false,
        idBot, creeLe,
        jobId: texte(p.jobId, 100), vendeurNom: nom, vendeurDiscordId: discordId || null, employeId: employe?.id ?? null,
        itemLabel: item, quantite, totalPrice,
        companyShare, description: texte(p.description, 500),
      },
    });
    return true;
  }, { timeout: 30_000 }).catch(err => { if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return true; throw err; });   // déjà enregistrée
  if (!enregistree) console.warn('[run] événement monitoring.sale ignoré : semaine verrouillée');
}

// ---------- objectif de run, en unités vendues (le palier choisi pour le grade, page Paie ; affiché page Quota) ----------
// Un grade sans ligne n'a pas d'objectif (quota 0, jamais « en retard »).
export async function quotasRun() {
  const lignes = await prisma.runsQuotaGrade.findMany();
  const parGrade = new Map(lignes.map(l => [l.gradeCle, l.quota]));
  return tousLesGrades().map(g => ({ cle: g.cle, libelle: g.libelle, quota: parGrade.get(g.cle) ?? 0 }));
}

// Quota de la semaine en cours pour un employé (Mon compte) : pas le classement complet, juste sa propre progression.
export async function monQuota(employeId: number) {
  const employe = await prisma.employe.findUnique({ where: { id: employeId }, select: { gradeCle: true } });
  if (!employe) return null;
  const debut = debutSemaineParis();
  const fin = finSemaineParis(debut);
  const [ventes, produits, quotas] = await Promise.all([
    prisma.run.findMany({ where: { employeId, supprimeeLe: null, creeLe: { gte: debut, lt: fin } }, select: { produitId: true, itemLabel: true, horsQuota: true, quantite: true } }),
    produitsRun(),
    quotasRun(),
  ]);
  return { ...resumeVentes(produits, ventes), quota: quotas.find(q => q.cle === employe.gradeCle)?.quota ?? 0 };
}

// total de l'équipe seul (Accueil) : le même que uniteSemaine de classementRuns
export async function totalRuns(lundi: string): Promise<number> {
  const debut = debutSemaineParis(lundi);
  const r = await prisma.run.aggregate({ where: { creeLe: { gte: debut, lt: finSemaineParis(debut) }, ...runsComptes }, _sum: { quantite: true } });
  return r._sum.quantite ?? 0;
}

// Cumul des unités vendues (quantite) d'une semaine (la semaine en cours par défaut, ou une semaine passée choisie
// par son lundi — jamais une semaine future : on reste sur la semaine en cours), comparé à l'objectif de chacun ;
// objectifEquipe : réglage de toute l'équipe (page Quota, onglet Réglages), comparé au total de l'entreprise sur cette semaine.
// lus : fiches actives et produits que l'appelant charge déjà pour lui (routes/run.ts), pour ne pas les relire
export async function classementRuns(semaineDemandee?: string, lus?: { employes: PromiseLike<Employe[]>; produits: PromiseLike<Awaited<ReturnType<typeof produitsRun>>> }) {
  const semaineCourante = debutSemaineParis();
  const debut = semaineDemandee ? debutSemaineParis(semaineDemandee) : semaineCourante;
  if (debut > semaineCourante) debut.setTime(semaineCourante.getTime());
  const fin = finSemaineParis(debut);
  const [employes, groupes, produits, quotas] = await Promise.all([
    lus?.employes ?? prisma.employe.findMany({ where: { statut: 'actif' } }),
    prisma.run.groupBy({ by: ['employeId', 'produitId', 'itemLabel', 'horsQuota'], where: { creeLe: { gte: debut, lt: fin }, supprimeeLe: null }, _sum: { quantite: true } }),
    lus?.produits ?? produitsRun(),
    quotasRun(),
  ]);
  const quotaParGrade = new Map(quotas.map(q => [q.cle, q.quota]));
  const ventes = groupes.map(g => ({ ...g, quantite: g._sum.quantite ?? 0 }));
  const parEmploye = new Map<number | null, typeof ventes>();
  for (const v of ventes) { const l = parEmploye.get(v.employeId); if (l) l.push(v); else parEmploye.set(v.employeId, [v]); }
  const lignes = employes
    .map(e => {
      const resume = resumeVentes(produits, parEmploye.get(e.id) ?? []);
      const quota = quotaParGrade.get(e.gradeCle) ?? 0;
      const g = gradeDe(e.gradeCle);
      return { id: e.id, nomComplet: nomComplet(e), grade: e.gradeCle, gradeLibelle: g?.libelle ?? e.gradeCle, position: g?.position ?? Number.MAX_SAFE_INTEGER, ...resume, quota };
    })
    .sort((a, b) => a.position - b.position || a.nomComplet.localeCompare(b.nomComplet, 'fr'));
  const classement = [...lignes].filter(l => l.unites > 0).sort((a, b) => b.unites - a.unites).slice(0, 5);
  return {
    debutSemaine: jourDeSemaineParis(debut),
    semaineCourante: jourDeSemaineParis(semaineCourante),
    // total de l'entreprise, y compris les ventes non rattachées à une fiche (pas seulement la somme des employés)
    uniteSemaine: resumeVentes(produits, ventes).unites,
    detailEquipe: resumeVentes(produits, ventes).produits,
    sansVendeur: parEmploye.has(null) ? resumeVentes(produits, parEmploye.get(null)!) : null,
    objectifEquipe: objectifEquipe('run_objectif_hebdo'),
    employes: lignes.map(({ position, ...l }) => l),
    classement: classement.map(({ position, produits, ...l }) => l),
  };
}
