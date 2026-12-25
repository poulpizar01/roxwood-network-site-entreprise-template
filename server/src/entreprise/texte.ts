// ENTREPRISE — normalisation des noms et des dates, partagée par les modules (RH, run, factures, services, agenda).

// pseudo Discord comparé sans casse ni espaces autour
export const normaliserPseudo = (brut: unknown): string => String(brut ?? '').trim().toLowerCase();
// nom comparé sans casse ni accents (« Élodie » = « elodie »)
export const normaliserTexte = (brut: unknown): string =>
  String(brut ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// texte reçu (bot, formulaire) coupé à `max` : sans caractère nul (refusé par PostgreSQL) ni demi-émoji laissé par la coupure
// (refusé en JSON). Même résultat que toWellFormed(), absent des types de la cible es2023.
export const texteBorne = (v: unknown, max: number): string => String(v ?? '').replace(/\0/g, '').trim().slice(0, max).replace(/\p{Surrogate}/gu, '\uFFFD');

// jour sans heure (AAAA-MM-JJ) : stocké en DATE, échangé tel quel — jamais d'heure ni de fuseau qui le décalerait
export const versDate = (jour: string): Date => new Date(`${jour}T00:00:00Z`);
export const versJour = (d: Date | null | undefined): string => (d ? d.toISOString().slice(0, 10) : '');
// date d'une facture saisie : l'instant même si c'est aujourd'hui (l'heure réelle, affichée à Paris), sinon le jour seul à minuit UTC
// (affiché sans heure : le navigateur reconnaît ce minuit pile). Les factures déjà saisies sont dans ce second cas.
export const instantFacture = (jour: string): Date => (jour === jourParis() ? new Date() : versDate(jour));
export const jourValide = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(versDate(v).getTime()) && versDate(v).toISOString().startsWith(v);
// date du jour à Paris (heure du serveur), AAAA-MM-JJ
export const jourParis = (instant?: string | Date): string => {
  const d = instant ? new Date(instant) : new Date();
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Number.isNaN(d.getTime()) ? new Date() : d);
};
// décalage (en minutes) de l'heure de Paris par rapport à UTC au jour donné (+60 en hiver, +120 en été)
const decalageParis = (d: Date): number => {
  const nom = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'shortOffset' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value ?? 'GMT+0';
  return (Number(/GMT([+-]\d+)/.exec(nom)?.[1]) || 0) * 60;
};
// lundi de la semaine en cours ou d'un jour donné (calendrier Paris), pour cumuler un objectif hebdomadaire (quota de
// runs) ou consulter une semaine passée. Minuit posé en heure de Paris (CET/CEST), pas en UTC.
export const debutSemaineParis = (jour?: string): Date => {
  const lundi = versDate(jour ?? jourParis());
  lundi.setUTCDate(lundi.getUTCDate() - ((lundi.getUTCDay() + 6) % 7));
  return new Date(lundi.getTime() - decalageParis(lundi) * 60000);
};
// jour (AAAA-MM-JJ) d'un instant renvoyé par debutSemaineParis : jamais versJour() (toISOString()) dessus — Paris
// étant toujours en avance sur UTC, cet instant (minuit à Paris) tombe la veille en UTC, et versJour renverrait donc
// le dimanche au lieu du lundi. Relire le jour en heure de Paris, comme la date du jour elle-même (jourParis).
export const jourDeSemaineParis = (d: Date): string => jourParis(d);
export function finSemaineParis(debut: Date): Date {
  const lundiSuivant = versDate(jourDeSemaineParis(debut));
  lundiSuivant.setUTCDate(lundiSuivant.getUTCDate() + 7);
  return debutSemaineParis(versJour(lundiSuivant));
}

// jours de la semaine (minuscules, sans accent), pour un réglage qui limite une action à certains jours (accès
// client aux contrats, parametres.ts) ; le nom du jour à Paris se lit en français, toujours en minuscules dans cette
// locale
export const JOURS_SEMAINE = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'] as const;
export const jourSemaineParis = (instant?: string | Date): string =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(instant ? new Date(instant) : new Date()).toLowerCase();

// instant exact d'un jour (AAAA-MM-JJ) et d'une heure (HH:MM) lus à l'heure de Paris, été comme hiver : le décalage est celui de
// Paris à CET instant, recalculé une fois (un changement d'heure passé à cheval sur le calcul se corrige au second passage)
export function instantParis(jour: string, heure: string): Date {
  const [a, m, j] = jour.split('-').map(Number), [h, mi] = heure.split(':').map(Number);
  const naif = Date.UTC(a, m - 1, j, h, mi);
  const decalage = (t: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(t));
    const g = (k: string) => Number(p.find(x => x.type === k)!.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - t;
  };
  return new Date(naif - decalage(naif - decalage(naif)));
}

// Instant d'un événement reçu du bot : l'horodatage du log (logTimestamp) sinon l'heure d'envoi (sentAt, celle du premier envoi : une
// nouvelle tentative après une panne renvoie le même corps). Sans cela, une vente du dimanche soir reçue après une coupure compterait
// dans la semaine suivante. Date invalide, ou à plus de 4 jours / dans le futur : l'instant de réception.
export function instantEvenement(payload: unknown, sentAt: string): Date {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const maintenant = Date.now();
  for (const v of [p.logTimestamp, sentAt]) {
    const t = typeof v === 'string' ? Date.parse(v) : NaN;
    if (Number.isFinite(t) && t <= maintenant + 5 * 60_000 && t >= maintenant - 4 * 86_400_000) return new Date(t);
  }
  return new Date(maintenant);
}

// Instant d'une vente ou d'une facture du bot (monitoring) : la date du log fait foi quel que soit son âge — un log rejoué
// après une longue coupure doit rester dans SA semaine, jamais glisser dans la semaine en cours (instantEvenement le
// ferait au-delà de 4 jours). Refusée : une date dans le futur, antérieure à 2020 ou qui n'est pas au format ISO ; on
// retombe alors sur instantEvenement (heure d'envoi, puis réception).
export function instantLogBot(payload: unknown, sentAt: string): Date {
  const v = (payload && typeof payload === 'object' ? (payload as Record<string, unknown>).logTimestamp : null);
  const t = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t >= Date.UTC(2020, 0, 1) && t <= Date.now() + 5 * 60_000 ? new Date(t) : instantEvenement(payload, sentAt);
}
