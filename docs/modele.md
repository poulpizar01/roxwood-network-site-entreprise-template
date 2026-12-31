# Modèle de site d'entreprise — Roxwood Network

Base réutilisable pour les sites des entreprises : une **vitrine** publique et un **espace de gestion** réservé aux employés (connexion Discord), servis par le même serveur Node (Express + PostgreSQL), déployés avec Docker derrière nginx.

Contrairement au [modèle des sites famille](https://github.com/poulpizar01/roxwood-network-site-famille-template), où l'espace membre est le même partout, chaque entreprise a une gestion différente (stocks, factures, rendez-vous, recrutement…). Ce modèle impose donc moins de choses : un **socle** commun — sécurité, connexion, comptes, grades et permissions, stockage des images, réception des webhooks du bot, Docker, nginx, sauvegardes, règles de code — et laisse **libres la vitrine comme la gestion**.

## Ce qui est commun, ce qui est propre à chaque site

| | **Socle — mutualisé, identique sur tous les sites** | **Entreprise — personnalisable, site par site** |
|---|---|---|
| Quoi | Serveur et sécurité, connexion Discord, comptes, grades et permissions, stockage d'images, webhooks du bot, base, déploiement, documentation, règles | La vitrine, la direction artistique, **toutes les pages de gestion**, les routes et les tables métier |
| Fichiers | `server/src/index.ts`, `server/src/socle/`, `server/prisma/schema/socle.prisma` (+ migrations `*_socle_*`), `server/Dockerfile`, `server/package.json`, `server/package-lock.json`, `server/prisma.config.ts`, `server/tsconfig.json`, `server/.gitignore`, `server/README.md`, `server/deploy/`, `server/test/socle-*.test.ts`, `socle/` (`socle.js`, `folkos.js`, `signature.css`), `aide-socle/`, `compose*.yaml`, `.env.example` (sauf sa dernière section), `docs/`, `.claude/skills/`, `CLAUDE.md`, `.gitignore`, `.dockerignore`, `.gitattributes` | `site.json`, `theme.css`, `tombola.css` (à la racine : les `{{cle}}` y sont remplacés), `index.html`, `404.html`, `confidentialite.html`, `robots.txt`, `sitemap.xml`, autres pages de la racine, `assets/` (dont `assets/js/` et `assets/css/`), `gestion/`, `server/src/entreprise/`, `server/prisma/schema/entreprise.prisma`, `aide/`, `ENTREPRISE.md`, `README.md`, `deploy/INSTALLATION.md` |
| Liberté | Aucune modification dans un site : les améliorations se font **dans le modèle**, puis chaque site les récupère | Totale, dans le respect des règles du socle (voir [CLAUDE.md](../CLAUDE.md)) |

Ce que le socle apporte, prêt à l'emploi :
- **Connexion Discord** réservée aux membres du serveur Discord de l'entreprise, comptes en attente de validation, super-admins (`SUPER_ADMIN_DISCORD_IDS`) avec tous les droits ;
- **Grades et permissions** : chaque grade coche des permissions (celles du socle et celles que déclare l'entreprise), peut être lié à un rôle Discord (attribué et retiré à la connexion) ; personne ne gère ce qui est au-dessus de lui ni n'accorde ce qu'il n'a pas ;
- **Contrôle d'accès** des pages et des routes côté serveur, politique de sécurité stricte (CSP à nonce), protection contre les requêtes d'un autre site, limites de requêtes ;
- **Images** : contrôle, réencodage WebP et dépôt sur le stockage distant (CDN) ;
- **Webhooks du bot Discord entreprise** ([roxwood-network-entreprise](https://github.com/poulpizar01/roxwood-network-entreprise)) : signature vérifiée, dédoublonnage, branchement sur le code de l'entreprise ;
- **Exploitation** : Docker (site, base, sauvegardes quotidiennes), nginx + HTTPS, plusieurs sites sur un même VPS, contrôle de santé, arrêt propre ;
- **Règles et outils** pour Claude Code : [CLAUDE.md](../CLAUDE.md), commandes `/audit` et `/conception`.

Et un **point de départ** côté entreprise, à transformer : une vitrine en trois styles au choix (Enseigne, Comptoir, Nuit), une gestion avec connexion, accueil, mon compte, comptes, grades, un agenda complet (événements personnels, d’équipe et par grade, types et droits exacts dans la fiche des grades), et un exemple complet de modules métier (RH, sanctions, prises de service, quota, factures, échéanciers, DOT, paie, contrats, contrats de travail, et les modules facultatifs de `site.json` : vitrine, avis, demandes, recrutement, boutique, stock, tombola, et un simulateur de tarifs pour les garages, éteint par défaut) — détail de cet exemple dans [ENTREPRISE.md](../ENTREPRISE.md).

En bas de chaque vitrine : la signature **« Développé par Roxwood Network »** (à garder, style dans `socle/signature.css`).

## Créer un nouveau site
1. **Nouveau dépôt** : sur GitHub, bouton **Use this template** → nom du dépôt du site. Le cloner sur le poste.
2. **Paramétrage** : `docker compose up`, puis ouvrir http://localhost:3000 : un projet neuf arrive sur l’écran `/projet`. Il règle l’identité, la couleur, le logo, le style de la vitrine et les modules, les enregistre dans [`site.json`](../site.json) (et `assets/` pour le logo) et relance le site. Il ne reste qu’à **commiter**. On y revient quand on veut ; en ligne, l’adresse n’existe pas (404).
   Ce que contient `site.json`, pour qui le modifie à la main : `nom` et `description` sont obligatoires, `couleur` (accent, `#rrggbb`) facultative, comme `couleur_secondaire` (boutons, tickets, primes de la vitrine) et `couleur_fond` (teinte des fonds) ; `palette` : `claire` (défaut), `teintee` ou `sombre` ; `style` : `enseigne` (défaut), `comptoir` ou `nuit` ; `modules` : ne garder que les modules voulus (`vitrine avis demandes recrutement simulateur annonces boutique quota stock tombola facturation contrats dot` ; `contrats` a besoin de `facturation`. Sans `facturation`, la boutique suit le paiement sur la commande et le quota ne garde que le run ; sans `dot`, ni paie à l’heure ni fiches de paie ; les données d’un module éteint restent en base.) — un module allumé publie ses pages et collecte des identités Discord ; le lien d’invitation au Discord de l’entreprise ne s’écrit pas ici : il se règle dans la gestion, Paramètres → Discord ; `catalogue` : ce que présente le module `annonces`, `immobilier` (défaut : vente et location) ou `decoration` (vente seulement), figé dès qu’une annonce existe ; toute autre clé texte est libre (`slogan`, `secteur`, `adresse`, `horaires`…), sauf les réservées, calculées par le site : `url`, `couleur_rvb`, `couleur_sombre` (le serveur ne démarre pas) et `police_style`, `largeur_nom`, `accent_lisible`, `sur_accent`, `inverse_accent`, `seconde`, `sur_seconde`, `trait_seconde`, `bouton_accent`, `texte_bouton_accent`, `souche`, `texte_souche`, `teinte`, `fond_page`, `fond_marque`, `accent_texte`, `texte_discret`, `etat_erreur`, `danger_fond`, `danger_texte`, `danger_trait`, `point_attente`, `point_ok`, `point_non` (valeur remplacée, avertissement dans les journaux). Un `style` inconnu ou une couleur facultative invalide ne bloque pas : avertissement, valeur ignorée. Dans une page, `{{cle}}` insère la valeur, `{{Cle}}` la même avec une majuscule, `{{url}}` l'adresse du site (`BASE_URL`).
3. **Direction artistique**, pour aller plus loin que le style choisi : [`theme.css`](../theme.css) (couleurs, polices dans `assets/fonts/`, formes) est chargé par toutes les pages et règle la gestion et les factures en image ; les fonds, les arrondis et, pour Comptoir et Nuit, la police de la vitrine se règlent dans la feuille de son style. La vitrine a une seule page d’accueil ([`index.html`](../index.html)), une feuille commune ([`assets/css/styles.css`](../assets/css/styles.css)) et une feuille par style (`assets/css/style-<style>.css`), dont une seule est chargée ; ses couleurs neutres et ses formes sont des variables en tête de cette feuille. La gestion ([`gestion/`](../gestion/)) est libre.
4. **Visuels** : le logo se règle dans `/projet` ; restent dans `assets/` `og-image.jpg` (1200 × 630). La grande photo d’accueil des styles Enseigne et Comptoir se règle dans la gestion (Paramètres, onglet Images) ; sans elle, le dernier service illustré donne la sienne, sinon la couleur et le logo. Le style Nuit montre les photos des services.
5. **Métier** : déclarer les permissions dans [`server/src/entreprise/permissions.ts`](../server/src/entreprise/permissions.ts), les tables dans [`entreprise.prisma`](../server/prisma/schema/entreprise.prisma), les routes dans `server/src/entreprise/routes/`, et brancher le tout dans [`server/src/entreprise/index.ts`](../server/src/entreprise/index.ts) (niveau d'accès des pages, routes, webhooks, liens et réglages de la page Paramètres).
6. **Notes** : réécrire [`README.md`](../README.md) (présentation du site, pour qui ouvre le dépôt) et [`ENTREPRISE.md`](../ENTREPRISE.md) (ce que fait le site, ses tables, ses pièges) et compléter [`confidentialite.html`](../confidentialite.html) avec ce que le site enregistre (un passage propre à un module s’écrit entre `<!--si module-->…<!--/si-->`, son remplaçant quand le module est éteint entre `<!--sans module-->…<!--/sans-->`).
7. **Déployer** : [server/README.md](../server/README.md).

### Ajouter une table ou une colonne au socle (dans le modèle)

Le modèle n'a pas toujours de base de dev sous la main : on fait générer le SQL exact par Prisma depuis le conteneur d'un site à jour, sans toucher à sa base.

```bash
# dans le modèle : modifier server/prisma/schema/socle.prisma, puis, depuis un site (conteneur <site>-app) :
docker exec <site>-app sh -c 'rm -rf /tmp/sch && mkdir /tmp/sch && cp /app/server/prisma/schema/*.prisma /tmp/sch/'
docker cp <modèle>/server/prisma/schema/socle.prisma <site>-app:/tmp/sch/socle.prisma
docker exec -w /app/server <site>-app npx prisma migrate diff --from-schema prisma/schema --to-schema /tmp/sch --script
```

Copier la sortie dans `server/prisma/migrations/<AAAAMMJJHHMMSS>_socle_<description>/migration.sql` du modèle (`_socle_` dans le nom : c'est ce qui la distingue de celles des sites). Seule exception : `20261121180000_webhooks_abonnements` (tables des abonnements webhook, du socle sans en porter le nom) : ne jamais la renommer, la retirer ni la regrouper. Une fois fusionné dans le site, `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script` doit répondre « empty migration ». Pas d'opération qui exige un super-utilisateur (la prod migre avec `site_app`).

### Récupérer plus tard les améliorations du socle
```bash
git remote add modele https://github.com/poulpizar01/roxwood-network-site-entreprise-template.git   # une seule fois
git fetch modele && git merge modele/main --allow-unrelated-histories                               # --allow-… : la première fois seulement
```
Les conflits éventuels ne portent que sur les fichiers personnalisables (`site.json`, `theme.css`, `gestion/`, `server/src/entreprise/`…) : y garder la version du site. Une nouvelle migration du socle arrive avec la mise à jour : la prod l'applique au démarrage ; en dev, `docker compose exec app npx prisma migrate dev` (s'il propose de remettre la base de dev à zéro, accepter). Un site qui a modifié un fichier du socle perd cette garantie : corriger plutôt dans le modèle.

**Note du 2026-12-12 (comptabilité en modules).** Sur un site créé avant cette date, ajouter `quota facturation contrats dot` aux `modules` de `site.json` avant de reprendre la mise à jour, sinon la comptabilité disparaît.

**Note du 2026-12-24 (module Stock).** Il reste éteint tant que `stock` n'est pas ajouté aux `modules` de `site.json`. Il exige le bot 1.2.0 ou plus récent. Ordre de mise en route : [deploy/INSTALLATION.md](../deploy/INSTALLATION.md), section 5.

**Note du 2026-12-28 (trois styles de vitrine).** Pour un site créé avant cette date. La vitrine a été réécrite. **Aucun conflit ne veut pas dire rien à faire** : git ne signale que les fichiers que le site avait modifiés. Les autres (pages, feuilles, scripts, `theme.css` resté d’origine, `site.json`) passent au nouveau modèle sans prévenir, et mélangés aux fichiers gardés ils cassent (boutique vide, couleurs absentes).

Dans les deux cas, partir d’une copie propre et s’arrêter avant le commit (commandes valables sous bash et PowerShell ; `--allow-unrelated-histories` en plus la première fois) :

```bash
git fetch modele
git merge --no-commit --no-ff modele/main
git checkout HEAD -- site.json    # le sien : le modèle y ajoute « style » et retire « serveur »
```

**Cas 1 : prendre un des trois styles.**

1. Prendre toute la vitrine du modèle. Les pages de la racine du modèle remplacent celles du site :
   ```bash
   git checkout modele/main -- ':(glob)*.html' theme.css assets/css assets/js
   ```
2. Reporter ses textes (`git show HEAD:index.html`, `HEAD:confidentialite.html`, `HEAD:404.html`) et, s’il en avait, ses polices de `theme.css`.
3. Une page ajoutée par le site n’est pas touchée, mais ses anciennes classes n’existent plus. Après `styles.css`, ajouter `<link rel="stylesheet" href="/assets/css/style-{{style}}.css">` ; précharger `/assets/fonts/{{police_style}}.woff2` ; revoir son balisage. Pour qu’elle porte le menu commun, l’ajouter à la liste de `server/src/entreprise/routes/accueil-public.ts`.
4. Régler les conflits restants, committer, puis choisir le style dans `/projet` (sans choix : Enseigne).

Avec une couleur claire, le texte posé sur elle passe du blanc au noir, gestion comprise. La section Avis de l’accueil montre jusqu’à neuf avis avec le style Nuit, quatre avec les autres.

**Cas 2 : garder sa vitrine.**

1. Reprendre toute la vitrine du site, et les écrans de gestion dont les aperçus vont avec elle :
   ```bash
   git checkout HEAD -- ':(glob)*.html' theme.css assets/css assets/js gestion/gestion.css gestion/vitrine.html gestion/facturation.html gestion/facturation.js
   ```
   Les corrections du modèle dans ces fichiers ne sont pas reprises. Si la fusion rattrape aussi des mises à jour plus récentes, lire `git diff HEAD modele/main -- gestion` avant : ces fichiers de gestion peuvent porter d’autres changements.
2. `server/src/entreprise/index.ts` : `import './style.js';` reste le premier import, même si le fichier était en conflit. Sans lui, les `{{…}}` des styles sortent tels quels.
3. Ajouter à la fin de `gestion/gestion.css` (aperçu des primes de la page Paie ; `gestion/paie.js` reste celui du modèle) :
   ```css
   .apercu-vitrine { display: block; width: 100%; min-height: 160px; border: 0; }
   ```
4. Dans `theme.css`, remplacer ces variables (ou les ajouter dans `:root`). Rien ne casse sans elles, mais une couleur claire se lit mal :
   ```css
   --accent-dark:{{accent_lisible}};   /* la couleur du site en texte, lisible sur les fonds de la gestion */
   --ticket-tiree:{{couleur_sombre}};  /* souche d’un ticket tiré */
   --on-accent:{{sur_accent}};         /* texte posé sur la couleur du site */
   ```
   Puis, aux deux endroits où l’ancienne nuance servait de fond au survol, mettre `var(--ticket-tiree)` à la place de `var(--accent-dark)` : `.btn--accent:hover` dans `assets/css/styles.css` et `.cm-etapes [aria-pressed=true]:hover` dans `gestion/gestion.css`. Sinon, avec une couleur claire, ces boutons deviennent illisibles au survol. Dans une feuille propre au site, faire de même partout où `var(--accent-dark)` est un fond.
5. Régler les conflits restants (`git status`), committer. Dans `server/test/accueil-style.test.ts`, retirer le test « index.html porte les conteneurs » : il décrit l’accueil du modèle.

Sur une ancienne vitrine, la photo d’accueil (Paramètres, onglet Images) n’a aucun effet. Les primes arrivent avec un nouveau balisage, sans style : habiller `.primes__tete`, `.primes__palier` (`b`, `span`, `small`, `em`) et `.primes__note`. Une page ajoutée par le site ne change pas.

**Note du 2026-12-31 (signature).** `assets/roxwood.png` est retiré : la signature du pied de page garde son texte seul. Dans un site aux pages personnalisées, supprimer la ligne `<img src="/assets/roxwood.png" …>` de chaque page de la racine.

**Note du 2026-12-31 (palettes).** `site.json` accepte `palette` (`claire` par défaut, `teintee`, `sombre`), choisie sur `/projet` : elle répartit les couleurs sur la vitrine et dans la gestion (menu, fonds, textes). **L’apparence d’un site existant change à la mise à jour**, même sans choisir de palette. Dans un `theme.css` personnalisé, `--accent` devient `{{accent}}` et ses transparences `{{accent_rvb}}` : sans cela, les boutons de la palette Sombre portent un texte calculé pour une autre couleur. Un site qui a personnalisé `theme.css` garde ses couleurs tant qu’il ne reprend pas les variables du modèle (`--bg` à `--line`, `--menu-*`, `--ok`, `--alerte`, `--erreur`, `--aplat`, `--sur-aplat`, `--bouton-bloc`, `--bouton-bloc-texte`, `--clair`, `--clair-rvb`, `--fonce`, `--sur-bloc`, `--menu-repere`, `color-scheme` et `--schema-vitrine`), et n’ajoute pas dans `:root` :
```css
--surface:{{surface}};--creux:{{creux}};--encre:{{encre}};--trait:{{trait}};--contour-champ:{{contour_champ}};--bloc:{{bloc}};--bloc-rvb:{{bloc_rvb}};
```

## Documentation
| Sujet | Où |
|---|---|
| Règles du socle, conventions, pièges (pour Claude Code et les développeurs) | [CLAUDE.md](../CLAUDE.md) |
| Présentation du site | [README.md](../README.md) |
| Notes propres au site (pour Claude Code et les développeurs) | [ENTREPRISE.md](../ENTREPRISE.md) |
| Le modèle : socle et entreprise, création d'un site, mises à jour, développement | ce document |
| Déployer sur un VPS, mettre à jour, sauvegarder, revenir en arrière, application Discord | [server/README.md](../server/README.md) |
| API du socle (routes, droits, limites) et ajout de routes par l'entreprise | [docs/api.md](api.md) |
| Webhooks du bot Discord entreprise | [docs/webhooks.md](webhooks.md) |
| nginx : HTTPS, rôle de chaque réglage, plusieurs sites, dépannage | [docs/nginx.md](nginx.md) |
| Stockage des images (disque ou CDN), contrat attendu du service | [docs/stockage.md](stockage.md) |
| Ordinateur en jeu (FolkOS) : affichage en iframe, connexion « IG » | [docs/folkos.md](folkos.md) |
| Audits par angle : prompts, commande `/audit` dans Claude Code | [docs/audits.md](audits.md) |
| Conception des pages : règles d'ergonomie, erreurs déjà commises, vérification (`/conception`) | [docs/design.md](design.md) |
| Aide en ligne : écrire un article | [docs/aide.md](aide.md) |
| Contrats de travail : documents propres au site | [docs/contrats-travail.md](contrats-travail.md) |
| Cahier des charges de l'opérateur pour l'ordinateur en jeu (fait foi) | [docs/guide-dev-fbfa.md](guide-dev-fbfa.md) |

## Développement
Prérequis : Docker Desktop.
```bash
docker compose up          # http://localhost:3000  ·  gestion : http://localhost:3000/gestion/
```
- Créer un `.env` à la racine (ignoré par git) contenant au moins `SITE_ID=<nom du site>` : sans lui, le projet Docker s'appelle `site`, et deux sites en dev partageraient la même base. Ne pas copier `.env.example` (sa ligne `COMPOSE_FILE` désactive les réglages de dev).
- Connexion sans Discord (bouton de connexion → compte « Dev local », propriétaire, tous les droits). Pour essayer un autre niveau d'accès : `http://localhost:3000/auth/discord?compte=<ID Discord>` ouvre la session d'un compte existant (dev uniquement).
- Paramétrage du projet (identité, style, modules) : http://localhost:3000/projet.
- Pages, CSS et JS : rafraîchir le navigateur suffit. Serveur (`server/src`) et `site.json` modifié à la main : `docker compose restart app`.
- Base : après une modification de `server/prisma/schema/entreprise.prisma`, `docker compose exec app npx prisma migrate dev --name <description>`, et **committer le dossier de migration créé**. `docker compose down -v` remet la base à zéro.
- Tests : `docker compose exec -w /app/server app npm test` (`server/test/` : `socle-*.test.ts` pour le socle, le reste pour le site).
- Tester les webhooks du bot en local : voir [docs/webhooks.md](webhooks.md#tester-en-local).

## Organisation
- `README.md` — présentation du site ; `site.json` — identité, style et modules (écran `/projet`) ; `theme.css` — couleurs et polices ; `ENTREPRISE.md` — notes du site
- `tombola.css` — ticket de tombola imprimé
- `index.html`, `404.html`, `confidentialite.html`, `robots.txt`, `sitemap.xml` — pages de la vitrine (plus `avis.html`, `annonces.html`, `annonce.html`, `boutique.html`, `mes-commandes.html` si leur module est allumé) (toujours à la racine : seul niveau servi)
- `gestion/` — espace employés (pages libres ; `index`, `attente`, `refuse`, `accueil` : noms imposés)
- `socle/` — scripts et styles communs servis au navigateur (`socle.js`, `folkos.js`, `signature.css`)
- `assets/` — logo, favicon, image de partage, logo Roxwood ; `assets/js/` et `assets/css/` — scripts et feuilles de la vitrine ; `assets/img/` — illustrations ; `assets/fonts/`, `assets/vendor/` — polices, bibliothèques
- `server/src/socle/` — socle du serveur ; `server/src/entreprise/` — code métier du site ; `server/src/index.ts` — assemblage
- `server/prisma/schema/` — `socle.prisma` + `entreprise.prisma` ; `server/prisma/migrations/` — migrations des deux
- `server/test/` — tests (`socle-*.test.ts` : socle ; les autres : site)
- `server/deploy/` — configuration nginx ; `compose.yaml` — site, base et sauvegardes ; `compose.override.yaml` — dev
- `docs/` — documentation ; `.claude/skills/` — commandes Claude Code (`/audit`, `/conception`)
