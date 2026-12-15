// ENTREPRISE — Agenda partagé : règles pures (sans base ni Discord), testées dans test/agenda.test.ts.
// Un événement est destiné à :
//   - perso : son auteur, et la personne choisie quand il l'a créé pour quelqu'un d'autre (prévenue sur Discord) ;
//   - tous  : tout compte validé ;
//   - grade : événements explicitement accessibles à ce grade.
// Chaque grade a trois listes explicites, réglées dans sa fiche (page Grades), sans héritage implicite.
// Les événements pour toute l'équipe ont des droits de consultation et de modification séparés.
// Le super-admin et le compte propriétaire ont tout. Ses propres événements, chacun les voit et les gère toujours ; le « Perso »
// d'un autre ne se gère que par son auteur.

export const DESTINATIONS = ['perso', 'tous', 'grade'] as const;
export type Destination = (typeof DESTINATIONS)[number];
export const estDestination = (v: unknown): v is Destination => typeof v === 'string' && (DESTINATIONS as readonly string[]).includes(v);

export type DroitsAgenda = {
  tout: boolean;
  consulter: string[];
  creer: string[];
  modifier: string[];
  consulterTous: boolean;
  gererTous: boolean;
};
export type DroitsEnregistres = {
  consulter: string[];
  creer: string[];
  modifier: string[];
  consulterTous?: boolean;
  gererTous?: boolean;
} | null;

// droits d'un compte (tout : super-admin ou Administrateur) ; une clé de grade supprimée est ignorée jusqu'au nettoyage de sa ligne
export function droitsAgenda(grades: readonly string[], gradeCle: string | null, tout: boolean, enregistres: DroitsEnregistres): DroitsAgenda {
  if (tout) return { tout: true, consulter: [...grades], creer: [...grades], modifier: [...grades], consulterTous: true, gererTous: true };
  const lire = (v: string[] | undefined): string[] => Array.isArray(v) ? [...new Set(v.filter(cle => grades.includes(cle)))] : [];
  if (!gradeCle || !grades.includes(gradeCle)) return { tout: false, consulter: [], creer: [], modifier: [], consulterTous: true, gererTous: false };
  return {
    tout: false,
    consulter: lire(enregistres?.consulter),
    creer: lire(enregistres?.creer),
    modifier: lire(enregistres?.modifier),
    consulterTous: enregistres?.consulterTous ?? false,
    gererTous: enregistres?.gererTous ?? false,
  };
}

const droitSurGrade = (autorisations: readonly string[], destination: string, destinationGrade: string | null): boolean =>
  destination === 'grade' && !!destinationGrade && autorisations.includes(destinationGrade);

// Valider (approuver/refuser) une absence : réservé à qui gère déjà l'agenda de toute l'équipe — aucun droit séparé à
// régler, et personne ne peut valider sa propre absence (vérifié en plus par l'appelant, routes/agenda.ts).
export const peutValiderAbsences = (d: DroitsAgenda): boolean => d.tout || (d.consulterTous && d.gererTous);

export type EvenementVu = { compteId: number | null; destination: string; destinationGrade: string | null; invitesDiscordIds?: readonly string[]; statutAbsence?: string | null };
export type Lecteur = { id: number; discordId: string | null };

export function voit(e: EvenementVu, moi: Lecteur, d: DroitsAgenda, _grades: readonly string[]): boolean {
  if (e.compteId === moi.id) return true;
  // une absence (même « perso » et sans invitation) se voit par qui peut la valider : sinon rien ne la lui montrerait
  if (e.statutAbsence && peutValiderAbsences(d)) return true;
  if (e.destination === 'perso') return !!moi.discordId && !!e.invitesDiscordIds?.includes(moi.discordId);
  if (e.destination === 'tous') return d.tout || d.consulterTous;
  return d.tout || droitSurGrade(d.consulter, e.destination, e.destinationGrade);
}

export function modifiable(e: EvenementVu, moi: Lecteur, d: DroitsAgenda, _grades: readonly string[]): boolean {
  // une absence refusée n'est plus qu'informative, en attendant sa purge (30 jours, purge.ts)
  if (e.statutAbsence === 'refuse') return false;
  if (e.compteId === moi.id) return true;
  // une absence déjà approuvée se corrige ou s'annule aussi par qui peut les valider (reste approuvée, l'auteur est prévenu)
  if (e.statutAbsence === 'approuve' && peutValiderAbsences(d)) return true;
  if (e.destination === 'perso') return false;
  if (e.destination === 'tous') return d.tout || (d.consulterTous && d.gererTous);
  return d.tout || droitSurGrade(d.modifier, e.destination, e.destinationGrade);
}

// créer (ou déplacer un événement vers) cette destination ; « perso » pour soi : toujours
export const peutCreer = (d: DroitsAgenda, destination: Destination, destinationGrade: string | null, _grades: readonly string[]): boolean =>
  destination === 'perso' || d.tout || (destination === 'tous' ? d.consulterTous && d.gererTous : droitSurGrade(d.creer, destination, destinationGrade));

// Une personne ne peut être invitée que si son grade exact est autorisé à la création.
export function peutInviter(d: DroitsAgenda, gradeCible: string | null, grades: readonly string[]): boolean {
  if (d.tout) return true;
  return !!gradeCible && grades.includes(gradeCible) && d.creer.includes(gradeCible);
}

// Un acteur ne peut accorder des droits qu'à son propre grade ou à un grade inférieur.
export function gradeAccordable(cle: string, grades: readonly string[], gradeActeur: string | null, proprietaire: boolean): boolean {
  if (!grades.includes(cle)) return false;
  if (proprietaire) return true;
  return !!gradeActeur && grades.includes(gradeActeur) && grades.indexOf(cle) >= grades.indexOf(gradeActeur);
}

// Comme les permissions : on n'accorde à un grade que des droits qu'on détient soi-même. Renvoie les grades ajoutés à
// la liste (par rapport à ce qui était enregistré) que l'acteur n'a pas dans sa propre liste ; retirer reste libre, et un
// droit déjà accordé par un supérieur peut être conservé.
export const ajoutsNonDetenus = (acteur: DroitsAgenda, propre: readonly string[], avant: readonly string[], apres: readonly string[]): string[] =>
  acteur.tout ? [] : apres.filter(cle => !avant.includes(cle) && !propre.includes(cle));

export const droitsInclusDansConsultation = (consulter: readonly string[], droits: readonly string[]): boolean =>
  droits.every(cle => consulter.includes(cle));

// « 2026-10-08 », « 14:30 », heure de Paris (celle du serveur RP, heure d'été comprise) → instant réel
export function parisVersDate(jour: string, heure: string): Date {
  const [a, mo, j] = jour.split('-').map(Number), [h, mi] = heure.split(':').map(Number);
  const naif = Date.UTC(a, mo - 1, j, h, mi);
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const decalage = (instant: number) => {
    const p = Object.fromEntries(format.formatToParts(new Date(instant)).map(x => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - instant;
  };
  const premier = naif - decalage(naif);
  return new Date(naif - decalage(premier));   // second passage : jour de changement d'heure
}

export type SalonDiscord = { id?: unknown; name?: unknown; type?: unknown; parent_id?: unknown; permission_overwrites?: { id?: unknown; type?: unknown }[] };

// ticket le plus récent de la personne : salon texte d'une des catégories réglées où elle a une permission à son nom
// (un bot de tickets ouvre ainsi le salon à celui qui l'a créé). Les ID Discord croissent avec le temps.
export function choisirTicket(salons: unknown, discordId: string, categories: readonly string[]): string | null {
  const tickets = (Array.isArray(salons) ? salons as SalonDiscord[] : [])
    .filter(c => c && c.type === 0 && /^\d{15,22}$/.test(String(c.id)) && categories.includes(String(c.parent_id ?? ''))
      && (c.permission_overwrites ?? []).some(o => String(o.type) === '1' && String(o.id) === discordId))
    .map(c => BigInt(String(c.id)));
  if (!tickets.length) return null;
  return String(tickets.reduce((a, b) => (b > a ? b : a)));
}

// ---- ticket partagé avec quelqu'un d'autre ----
// Un bot de tickets ouvre aussi des salons à du staff : le ticket le plus récent d'une personne peut être celui d'un client
// ou d'un candidat. Toute autre permission nominative (bots exclus ; les rôles ne comptent pas) suspend l'envoi : l'appelant
// ne poste qu'après confirmation, et `cle` lie cette confirmation au salon et aux personnes qui ont été montrés.
export type Doute = { salon: string; noms: string[]; cle: string };
type MembreDiscord = { nick?: unknown; user?: { bot?: unknown; global_name?: unknown; username?: unknown } } | null;
const INCONNU = 'un compte non identifié';

export async function douteTicket(salons: unknown, discordId: string, categories: readonly string[], serveur: string,
  appel: (methode: 'GET', chemin: string) => Promise<unknown>, vus = new Map<string, Promise<string | null>>()): Promise<Doute | null> {
  const ticket = choisirTicket(salons, discordId, categories);
  if (!ticket) return null;
  const salon = (salons as SalonDiscord[]).find(c => String(c?.id) === ticket)!;
  const autres = (salon.permission_overwrites ?? []).filter(o => String(o.type) === '1' && String(o.id) !== discordId && /^\d{15,22}$/.test(String(o.id))).map(o => String(o.id)).sort();
  // null : un bot, ou une personne partie du serveur (elle ne lit plus rien) ; illisible : comptée, dans le doute
  const nomDe = (id: string) => {
    let nom = vus.get(id);
    if (!nom) vus.set(id, nom = appel('GET', `/guilds/${serveur}/members/${id}`).then(
      m => { const x = m as MembreDiscord; return x?.user?.bot ? null : String(x?.nick || x?.user?.global_name || x?.user?.username || INCONNU); },
      (e: { code?: unknown } | null) => (e?.code === 10007 ? null : INCONNU)));
    return nom;
  };
  const personnes = (await Promise.all(autres.map(async id => ({ id, nom: await nomDe(id) })))).filter(p => p.nom !== null);
  return personnes.length ? { salon: String(salon.name ?? 'ticket'), noms: personnes.map(p => p.nom!), cle: `${ticket}:${personnes.map(p => p.id).join(',')}` } : null;
}

// texte de la fenêtre de confirmation : une seule, qui liste tous les tickets concernés
export function texteDoute(cas: { nom: string; doute: Doute }[]): string {
  const salon = (d: Doute) => `« ${d.salon} »`;
  if (cas.length === 1) {
    const { nom, doute: d } = cas[0], seul = d.noms.length === 1;
    return `Le ticket trouvé pour ${nom}, ${salon(d)}, est aussi ouvert à ${seul ? 'une autre personne' : 'd’autres personnes'} : ${d.noms.join(', ')}. C’est peut-être le ticket d’un client ou d’un candidat, et ${seul ? 'il pourra' : 'ces personnes pourront'} lire ce message.`;
  }
  return `Les tickets trouvés sont aussi ouverts à d’autres personnes : ${cas.map(c => `pour ${c.nom}, ${salon(c.doute)} (${c.doute.noms.join(', ')})`).join(' ; ')}. Ce sont peut-être des tickets de clients ou de candidats, et ces personnes pourront lire le message.`;
}
