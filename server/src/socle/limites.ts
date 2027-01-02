// SOCLE — limites de requêtes (express-rate-limit), à part de security.ts : ce fichier n'importe rien du code de
// l'entreprise, si bien qu'une route de l'entreprise peut l'importer (directement ou via socle/images.ts) sans créer de
// dépendance circulaire — security.ts, lui, lit entreprise.csp, et l'entreprise n'y serait pas encore chargée.
import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { identiteVerifiee } from './routes/discord-leger.js';

// Clé des limites : la personne si on la connaît (compte connecté, sinon Discord vérifié sur une page publique), sinon
// l'adresse IP. Une adresse peut être partagée par beaucoup de visiteurs (proxy devant nginx, même réseau) : comptés
// ensemble, ils se bloqueraient les uns les autres.
export const parCompte = (req: Request) => {
  if (req.session?.compteId) return `c${req.session.compteId}`;
  const discord = identiteVerifiee(req);
  return discord ? `d${discord.id}` : ipKeyGenerator(req.ip ?? '');
};
// limite réutilisable par les routes de l'entreprise : limiter(minutes, nombre, message, clé?, ignorer?, échecs seuls?)
export const limiter = (windowMin: number, limit: number, error: string, key?: (req: Request) => string, skip?: (req: Request) => boolean, echecsSeuls = false) => rateLimit({
  windowMs: windowMin * 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  ...(key && { keyGenerator: key }),
  ...(skip && { skip }),
  skipSuccessfulRequests: echecsSeuls,
  message: { error },
});

export const limits = {
  // toute l'API : large, contre les scripts qui s'emballent
  api: limiter(1, 240, 'Trop de requêtes, réessayez dans une minute.', parCompte),
  // connexion Discord : par adresse (personne n'est encore identifié), donc large : le retour d'une vérification Discord
  // publique y passe aussi, et toute une session de formation ou une ouverture de boutique arrive en même temps
  auth: limiter(15, 300, 'Trop de tentatives de connexion, réessayez dans quelques minutes.'),
  // webhooks du bot : par adresse, et seules les requêtes refusées comptent (signature fausse, corps illisible…). Le bot
  // envoie par rafales (une synchronisation = un événement par ligne) : compter aussi les envois acceptés lui ferait
  // perdre des événements au-delà de quelques passes de nouvelles tentatives.
  webhooks: rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false, skipSuccessfulRequests: true, message: { error: 'Trop de webhooks refusés.' } }),
  // envoi de fichiers (images traitées en mémoire) : à poser sur chaque route d'envoi, avant multer
  upload: limiter(10, 20, 'Trop de fichiers envoyés d’un coup, réessayez dans quelques minutes.', parCompte),
};
