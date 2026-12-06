// ENTREPRISE — cache de 60 s des sections de l'accueil public (lu par routes/accueil-public.ts). Module feuille, sans aucun import :
// les routes qui le vident (vitrine, avis, apparence, paie) ne doivent pas importer accueil-public, qui remonte jusqu'à index.ts
// (cycle : l'await des routes de module ne se résout jamais et le serveur, comme les tests, ne démarre pas).
export const DUREE_CACHE_ACCUEIL_MS = 60_000;
export const cacheAccueil: { entree: { le: number; donnees: Promise<unknown> } | null } = { entree: null };
export const viderCacheAccueil = () => { cacheAccueil.entree = null; };
