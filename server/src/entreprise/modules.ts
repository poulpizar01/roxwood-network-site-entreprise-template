// ENTREPRISE — modules activables, choisis dans site.json (« modules »: "vitrine avis demandes"). Un module absent :
// ses pages de gestion/ répondent 404 (entreprise.pagesInactives), ses permissions ne sont pas déclarées (absentes de la
// page Grades), ses routes ne sont pas montées, sa section de vitrine n'est pas rendue. Ce fichier n'importe que le
// registre de site.ts : permissions.ts et index.ts le lisent avant les routes.
import { modulesActifs, moduleActif, site } from '../socle/site.js';

// ce que présente le module « annonces » (site.json, « catalogue ») : choisi sur l'écran de paramétrage, jamais dans la gestion
export const CATALOGUES = ['immobilier', 'decoration'] as const;
export type TypeCatalogue = typeof CATALOGUES[number];
export const estCatalogue = (v: unknown): v is TypeCatalogue => CATALOGUES.includes(v as TypeCatalogue);
export const typeCatalogue: TypeCatalogue = estCatalogue(site.catalogue) ? site.catalogue : 'immobilier';
if (site.catalogue && site.catalogue !== typeCatalogue) console.warn(`site.json : catalogue inconnu « ${site.catalogue} » (connus : ${CATALOGUES.join(', ')}), ${typeCatalogue} utilisé`);

// pages : pages de gestion/ du module (sans .html) → niveau d'accès, déclaré seulement si le module est allumé (un niveau qui nomme une
// permission absente ferait refuser le démarrage) ; permissions : clés déclarées dans permissions.ts, retirées si le module est éteint
// publiques : pages de la racine du site (sans .html) qui n'existent que si le module est allumé
// api : débuts d'adresses de l'API fermés (404) quand le module est éteint, pour les fichiers de routes partagés ou toujours montés
// requiert : modules sans lesquels celui-ci ne peut pas fonctionner (démarrage refusé)
// Une page, une permission ou une adresse citée par plusieurs modules existe dès que l'un d'eux est allumé (catalogue : boutique
// ou facturation). L'ordre compte : pour une même page, le dernier module allumé donne son niveau d'accès.
export const MODULES: Record<string, { pages: Record<string, string>; permissions: string[]; publiques?: string[]; api?: string[]; requiert?: string[] }> = {
  // deux onglets, chacun avec sa permission : la page s’ouvre avec l’une des deux « voir » (vitrine-voir, postes-voir)
  vitrine: { pages: { vitrine: 'vitrine-voir|postes-voir' }, permissions: ['vitrine-voir', 'vitrine', 'postes-voir', 'postes'] },
  avis: { pages: { avis: 'avis-voir' }, permissions: ['avis-voir', 'avis'], publiques: ['avis'] },
  demandes: { pages: { demandes: 'demandes-voir' }, permissions: ['demandes-voir', 'demandes-gerer', 'demandes-parametrer'] },
  // permissions : celles de RH (rh-voir, rh-creer…), toujours déclarées ; le module n'en ajoute pas
  // aucune page à part : le recrutement est fait des onglets « Candidatures » et « Réglages » de la page Employés (rh.html)
  recrutement: { pages: {}, permissions: [] },
  // simulateur de tarifs, pour les garages : une section de l'accueil et rien d'autre (simulateur.ts)
  simulateur: { pages: {}, permissions: [] },
  // catalogue d'annonces, pour les agences immobilières et les décorateurs (annonces.ts)
  annonces: { pages: { annonces: 'annonces-voir' }, permissions: ['annonces-voir', 'annonces', 'annonces-supprimer', 'annonces-parametrer'], publiques: ['annonces', 'annonce'] },
  // boutique du site : articles du catalogue de facturation, commandes suivies dans gestion/commandes.html (boutique.ts)
  boutique: { pages: { commandes: 'commandes-voir', facturation: 'catalogue' }, permissions: ['commandes-voir', 'commandes', 'commandes-parametrer', 'catalogue'], publiques: ['boutique', 'mes-commandes'], api: ['/api/compta/catalogue'] },
  // page Quota : run, et factures avec le module « facturation »
  quota: { pages: { quota: 'rh-voir' }, permissions: ['ventes', 'quota-parametrer'], api: ['/api/run', '/api/compta/factures/classement'] },
  // tombolas publiques et, avec « quota », des employés (leurs tickets sont montrés sur la page Quota)
  tombola: { pages: { tombola: 'tombola-voir' }, permissions: ['tombola-voir', 'tombola', 'tombola-annuler'] },
  // stock des coffres, alimenté par les logs que le bot envoie (monitoring.storage)
  stock: { pages: { stock: 'stock-voir' }, permissions: ['stock-voir', 'stock'], api: ['/api/stock'] },
  // factures, devis, échéanciers ; le catalogue (onglet de la même page) sert aussi à la boutique
  facturation: {
    pages: { facturation: 'factures-voir|devis-voir|catalogue', 'facture-signature': 'public', echeanciers: 'factures-voir' },
    permissions: ['factures-voir', 'factures', 'devis-voir', 'devis', 'catalogue', 'facturation-parametrer'],
    api: ['/api/compta/catalogue', '/api/compta/clients', '/api/compta/factures', '/api/compta/facturation', '/api/echeanciers', '/api/echeances', '/api/commandes/:id/facturer'],
  },
  contrats: {
    requiert: ['facturation'],
    pages: { contrats: 'contrats-voir', beneficiaires: 'contrats-beneficiaires', 'contrat-client': 'public' },
    permissions: ['contrats-voir', 'contrats', 'contrats-parametrer', 'contrats-beneficiaires'],
    api: ['/api/contrats', '/api/beneficiaires', '/api/demandes/:id/contrat'],
  },
  // relevé, déclaration, fiches de paie, paie à l'heure, verrouillage des semaines
  dot: { pages: { dot: 'compta-voir' }, permissions: ['compta-voir', 'compta'], api: ['/api/compta/tablettes', '/api/compta/dot'] },
};

// une faute de frappe dans site.json se voit au démarrage, pas par un module qui ne s'allume jamais
const inconnus = [...modulesActifs].filter(m => !(m in MODULES));
if (inconnus.length) { console.error(`site.json : module inconnu « ${inconnus.join(', ')} » (connus : ${Object.keys(MODULES).join(', ')})`); process.exit(1); }

for (const [m, d] of Object.entries(MODULES)) {
  const manquants = moduleActif(m) ? (d.requiert ?? []).filter(r => !moduleActif(r)) : [];
  if (manquants.length) { console.error(`site.json : le module « ${m} » a besoin du module « ${manquants.join(', ')} » : ajoutez-le dans « modules » ou retirez « ${m} »`); process.exit(1); }
}

export { moduleActif };
// page publique : garde les passages <!--si module-->…<!--/si--> des modules allumés et <!--sans module-->…<!--/sans--> des éteints,
// puis retire la section « data-anciennes » restée vide. Un passage n'en contient pas un autre de la même sorte.
// « decoration » : catalogue d'annonces de ce type (celui en place peut différer de site.json : l'appelant le donne)
export const selonModules = (html: string, catalogue: TypeCatalogue = typeCatalogue): string => html
  .replace(/<!--(si|sans) ([\w+-]+)-->([\s\S]*?)<!--\/\1-->/g, (_, sens, m, contenu) => m.split('+').every((x: string) => x === 'decoration' ? catalogue === x : moduleActif(x)) === (sens === 'si') ? contenu : '')   // « a+b » : tous allumés
  .replace(/<section data-anciennes>(?:(?!<li)[\s\S])*?<\/section>/, '');
// ce que citent les modules éteints et qu'aucun module allumé ne cite
const eteints = (cites: (d: typeof MODULES[string]) => string[]): string[] => {
  const allumes = new Set(Object.entries(MODULES).filter(([m]) => moduleActif(m)).flatMap(([, d]) => cites(d)));
  return [...new Set(Object.entries(MODULES).filter(([m]) => !moduleActif(m)).flatMap(([, d]) => cites(d)))].filter(x => !allumes.has(x));
};
export const pagesInactives = eteints(d => Object.keys(d.pages));
export const apiInactives = eteints(d => d.api ?? []);
// niveaux d'accès des pages des modules allumés (entreprise.pages)
export const pagesDesModules: Record<string, string> = Object.assign({}, ...Object.entries(MODULES).filter(([m]) => moduleActif(m)).map(([, d]) => d.pages));
export const pagesPubliquesInactives = eteints(d => d.publiques ?? []);
export const permissionsInactives = new Set(eteints(d => d.permissions));
