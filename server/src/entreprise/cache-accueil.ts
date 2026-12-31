// ENTREPRISE — cache de 60 s des sections de l'accueil public et du catalogue d’annonces (lu par routes/accueil-public.ts). Module feuille, sans aucun import :
// ceux qui le vident (routes annonces, vitrine, avis, apparence, paie ; tombola.ts) ne doivent pas importer accueil-public, qui remonte jusqu'à index.ts
// (cycle : l'await des routes de module ne se résout jamais et le serveur, comme les tests, ne démarre pas).
export const DUREE_CACHE_ACCUEIL_MS = 60_000;
export const cacheAccueil: { entree: { le: number; donnees: Promise<unknown> } | null } = { entree: null };
export const viderCacheAccueil = () => { cacheAccueil.entree = null; };
