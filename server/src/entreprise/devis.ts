// ENTREPRISE — état d'un devis : une facture marquée « devis » (colonne nature de la table factures), « en attente d'accord » jusqu'au
// bon pour accord du client. Fichier sans dépendance (texte.ts seulement) : demandes.ts le lit sans charger facture.ts, qui remonte
// jusqu'à index.ts.
import { jourParis } from './texte.js';

// passée sa date de validité (dateEcheance, incluse) un devis en attente est « Expiré » : lu à l'affichage, rien à planifier
export const devisExpire = (f: { nature: string; statutPaiement: string; dateEcheance: Date | null }): boolean =>
  f.nature === 'devis' && f.statutPaiement === 'EN_ATTENTE' && f.dateEcheance !== null && jourParis(f.dateEcheance) < jourParis();
