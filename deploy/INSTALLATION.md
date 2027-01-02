# Installation de <entreprise> — guide pour la personne qui installe

<!-- ENTREPRISE — guide d'installation propre au site (server/README.md, « Installer le site »). Le modèle n'en donne
que le squelette : chaque site remplit les « à compléter » et retire ce qui ne le concerne pas.
Remplacer <entreprise> par son nom (ce fichier n'est pas servi par le site). -->

Ce guide complète [`server/README.md`](../server/README.md), qui décrit l'installation commune à tous les sites du réseau (VPS, Docker, nginx, certificat, sauvegardes). Ici : seulement ce qui est propre à ce site. Chez Flashback FA, l'opérateur installe le site et remplit le `.env` lui-même ([docs/guide-dev-fbfa.md](../docs/guide-dev-fbfa.md), A1).

## 1. Qui fournit quoi

| Élément | Fourni par | Où il va |
|---|---|---|
| Domaine (sous `*.fbfa.fr`), port, base de données | l'opérateur | `BASE_URL`, `HOST_PORT`, `POSTGRES_*` (`.env`) |
| Application Discord (identifiant, secret) et bot | l'opérateur | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` |
| ID du serveur Discord de l'entreprise | l'entreprise | `DISCORD_GUILD_ID` |
| ID Discord des super-admins | l'entreprise | `SUPER_ADMIN_DISCORD_IDS` |
| Stockage des images (adresse, jeton) | l'opérateur | `STORAGE_URL`, `STORAGE_TOKEN`, `STORAGE_PREFIX` |
| Ordinateur en jeu et connexion « IG » | l'opérateur | `FOLKOS_*` (section 4) |
| *à compléter : autre service propre au site* | | |

## 2. Variables propres au site

Dernière section de [`.env.example`](../.env.example). *À compléter : chaque variable, sa valeur attendue, qui la fournit — ou « aucune ».*

## 3. Discord

**Adresse de retour (OAuth2 → Redirects)** à déclarer dans l'application : `https://<domaine>/auth/discord/callback`, une seule, pour la connexion à la gestion comme pour la vérification Discord des pages publiques.

**Bot** : inviter sur le serveur de l'entreprise (OAuth2 → URL Generator, scope `bot`) avec ces droits :
- aucun pour le socle (lecture des rôles et des membres) ;
- pour l'exemple fourni (retirer les lignes des modules éteints) :

| Droit | Ce qui s'en sert |
|---|---|
| Voir les salons | tous les envois ci-dessous ; recherche des tickets (agenda, contrats de travail) |
| Gérer les salons | ouvrir le salon d'un client (modules `demandes`, `boutique`, `facturation`) ou d'une candidature (`recrutement`) |
| Gérer les rôles (dans un salon : « Gérer les permissions ») | donner à ce salon les droits de sa catégorie et y ajouter la personne |
| Envoyer des messages | factures, devis et liens (`facturation`), commandes (`boutique`), suivi des candidatures, agenda, contrats de travail |
| Joindre des fichiers | image de la facture ou du devis (`facturation`, `boutique`) ; sans ce droit, l'envoi par l'équipe est refusé, et les envois automatiques partent sans l'image |
| Intégrer des liens | récapitulatif à l'ouverture d'un salon (`demandes`, `boutique`) ; sans ce droit, le message part sans l'encadré |
| Mentionner @everyone, @here et tous les rôles | notifier le rôle choisi dans les Réglages de Demandes et de Commandes ; inutile si ce rôle est mentionnable par tous. Le rôle doit aussi voir la catégorie des salons clients |

Discord ne laisse un bot accorder dans un salon que les droits qu'il a lui-même : donner aussi au bot chaque droit que les catégories ci-dessous accordent ou refusent (lire l'historique, joindre des fichiers…). Une catégorie ou un salon privé doit en plus autoriser le bot. Sans ces droits, les dossiers sont enregistrés mais aucun salon ne s'ouvre ni aucun message ne part (la cause est dans `docker logs <SITE_ID>-app`). Les messages privés (agenda, contrats de travail, sans ticket) ne demandent aucun droit, mais la personne doit les accepter.

**Salons et catégories utilisés** : ils se choisissent dans la gestion, pas dans le `.env`. Retirer ceux des modules éteints.

| Réglage (clé) | Où | Module |
|---|---|---|
| Catégorie des salons clients (`demandes_categorie_discord`) | Paramètres → Discord | `demandes` ou `boutique` (sert aussi aux liens de devis de `facturation`) |
| Catégorie des salons de candidature (`candidatures_categorie_discord`) | Paramètres → Discord | `recrutement` |
| Catégories des tickets (`agenda_categories_tickets`) | Paramètres → Discord | agenda (toujours) et contrats de travail ; vide : message privé seulement |
| Salon d'un contrat (à la main) | fiche du contrat | `contrats` |

## 4. Ordinateur en jeu (FolkOS)

*À retirer si le site ne s'affiche pas en jeu.* Détail : [docs/folkos.md](../docs/folkos.md).

- `FOLKOS_HOTE` : origine de l'ordinateur en jeu, fournie par l'opérateur.
- `FOLKOS_CADRES=https://*.fbfa.fr https://fbfa.fr`.
- Connexion « IG » : `FOLKOS_ID_BASE`, `FOLKOS_CLIENT_ID`, `FOLKOS_CLIENT_SECRET`, avec :
  - `BASE_URL` sous `*.fbfa.fr` (le cookie secret du ticket n'est envoyé qu'à ce domaine) ;
  - le scope **`discord`** accordé au client (le compte est retrouvé par son ID Discord ; les autres scopes ne servent pas) ;
  - l'adresse à déclarer : `https://<domaine>/auth/folkos` (et non `/api/folkos`).

## 5. Après la mise en ligne

Ordre commun (super-admin, grades, employés) : [`server/README.md`](../server/README.md), « Première connexion ». Puis, propre à ce site :
1. *À compléter : réglages de Gestion → Paramètres, onglet par onglet.*
2. *À compléter : abonnements aux webhooks du bot, s'il y en a (Gestion → Bot Discord → Abonnements).*
3. **Stock des coffres** (module `stock`, bot 1.2.0 ou plus récent), dans cet ordre :
   1. dans le panneau « Monitoring » du bot, régler le salon commun des coffres de l'entreprise, puis ajouter un salon par coffre supplémentaire (jamais deux coffres dans le même) ;
   2. Gestion → Bot Discord → **Coffres** → **Configurer** : créer l'abonnement `monitoring.storage` et coller sa clé. Rien d'antérieur à l'abonnement n'est envoyé ;
   3. faire un dépôt en jeu dans chaque coffre, puis le nommer et choisir qui le voit ;
   4. compter chaque coffre (Stock → **Nouvel inventaire**) : tant qu'un objet n'est pas compté, sa quantité est « Inconnue ».
4. **nginx : routes d'envoi d'image.** Traitement (sharp), quatre dépôts sur le stockage (jusqu'à 30 s chacun) et, pour une candidature, création du salon Discord peuvent dépasser les 60 s de nginx : l'utilisateur verrait une erreur alors que l'envoi aboutit. Ajouter dans le bloc HTTPS du site (`/etc/nginx/sites-available/<domaine>.conf`), après `location /`, puis `nginx -t` et recharger :
   ```nginx
   location ~ ^/api/(candidatures|rh/employes/\d+/(piece-identite|contrats)|rh/contrats/\d+|apparence/\w+|compta/catalogue/\d+/photo|vitrine/services/\d+/photo)$ {
       limit_req zone=<SITE_ID> burst=120 nodelay;
       limit_req_status 429;
       proxy_pass http://127.0.0.1:<HOST_PORT>;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-Host $host;
       proxy_read_timeout 180s;
   }
   ```
   `client_max_body_size 11m` du bloc HTTPS s'applique aussi ici (10 Mo par image ; 5 Mo en tout pour les pièces d'une candidature). Une route d'envoi ajoutée plus tard par le site s'ajoute au motif.

## 6. Vérifications

| Vérifier | Résultat attendu |
|---|---|
| `docker logs <SITE_ID>-app` | se termine par `en écoute sur le port 3000 (https://<domaine>)` |
| Connexion Discord à `https://<domaine>/gestion/` | le super-admin arrive sur l'accueil |
| Connexion depuis l'ordinateur en jeu (si utilisé) | arrivée sur l'accueil ; aucune ligne `[FolkOS] refus` dans les journaux (sinon, son champ `nonce_check` dit pourquoi) |
| *à compléter* | |

## 7. Liste de contrôle

- [ ] Liste commune de [`server/README.md`](../server/README.md) cochée
- [ ] Adresse de retour Discord déclarée (section 3)
- [ ] Bot invité avec les droits de la section 3, et autorisé sur les catégories et salons utilisés
- [ ] Ordinateur en jeu : `BASE_URL` sous `*.fbfa.fr`, scope `discord`, `/auth/folkos` déclaré (si utilisé)
- [ ] Réglages et abonnements de la section 5 faits
- [ ] Vérifications de la section 6 au résultat attendu
