// ENTREPRISE — garde d'une route dont la permission appartient à un module (modules.ts), dans un fichier de routes toujours
// chargé : permission() refuse au démarrage la clé d'un module éteint ; la route répond alors 404, comme si elle n'existait pas.
import type { RequestHandler } from 'express';
import { permission } from '../socle/http.js';
import { permissionsInactives } from './modules.js';

export const absente: RequestHandler = (_req, res) => { res.status(404).json({ error: 'introuvable' }); };
export const permissionSi = (cle: string): RequestHandler[] => (permissionsInactives.has(cle) ? [absente] : permission(cle));
