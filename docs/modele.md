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

Et un **point de départ** côté entreprise, à transformer : une vitrine sobre, une gestion avec connexion, accueil, mon compte, comptes, grades, un agenda complet (événements personnels, d’équipe et par grade, types et droits exacts dans la fiche des grades), et un exemple complet de modules métier (RH, sanctions, prises de service, quota, factures, échéanciers, DOT, paie, contrats, contrats de travail, et les modules facultatifs de `site.json` : vitrine, avis, demandes, recrutement, boutique, stock, tombola) — détail de cet exemple dans [ENTREPRISE.md](../ENTREPRISE.md).

En bas de chaque vitrine : la signature **« Développé par Roxwood Network »** (à garder, style dans `socle/signature.css`).

## Créer un nouveau site
1. **Nouveau dépôt** : sur GitHub, bouton **Use this template** → nom du dépôt du site. Le cloner sur le poste.
2. **Identité** : remplir [`site.json`](../site.json). `nom` et `description` sont obligatoires, `couleur` (accent, `#rrggbb`) facultative ; `modules` : ne garder que les modules voulus (`vitrine avis demandes recrutement boutique quota stock tombola facturation contrats dot` ; `contrats` a besoin de `facturation`. Sans `facturation`, la boutique suit le paiement sur la commande et le quota ne garde que le run ; sans `dot`, ni paie à l’heure ni fiches de paie ; les données d’un module éteint restent en base.) — un module allumé publie ses pages et collecte des identités Discord ; le lien d’invitation au Discord de l’entreprise ne s’écrit pas ici : il se règle dans la gestion, Paramètres → Discord ; toute autre clé texte est libre (`slogan`, `secteur`, `adresse`, `horaires`…). Dans une page, `{{cle}}` insère la valeur, `{{Cle}}` la même avec une majuscule, `{{url}}` l'adresse du site (`BASE_URL`).
3. **Direction artistique** : [`theme.css`](../theme.css) (couleurs, polices dans `assets/fonts/`, formes), chargé par toutes les pages. Puis la vitrine ([`index.html`](../index.html), [`assets/css/styles.css`](../assets/css/styles.css)) et la gestion ([`gestion/`](../gestion/)) : libres.
4. **Visuels** (dans `assets/`) : `logo.png` (carré, fond transparent), `favicon.png`, `og-image.jpg` (1200 × 630). Ne pas toucher à `roxwood.png`.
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
- Pages, CSS, JS et `site.json` : rafraîchir le navigateur suffit. Serveur (`server/src`) : `docker compose restart app`.
- Base : après une modification de `server/prisma/schema/entreprise.prisma`, `docker compose exec app npx prisma migrate dev --name <description>`, et **committer le dossier de migration créé**. `docker compose down -v` remet la base à zéro.
- Tests : `docker compose exec -w /app/server app npm test` (`server/test/` : `socle-*.test.ts` pour le socle, le reste pour le site).
- Tester les webhooks du bot en local : voir [docs/webhooks.md](webhooks.md#tester-en-local).

## Organisation
- `README.md` — présentation du site ; `site.json` — identité ; `theme.css` — couleurs et polices ; `ENTREPRISE.md` — notes du site
- `tombola.css` — ticket de tombola imprimé
- `index.html`, `404.html`, `confidentialite.html`, `robots.txt`, `sitemap.xml` — pages de la vitrine (plus `avis.html`, `boutique.html`, `mes-commandes.html` si leur module est allumé) (toujours à la racine : seul niveau servi)
- `gestion/` — espace employés (pages libres ; `index`, `attente`, `refuse`, `accueil` : noms imposés)
- `socle/` — scripts et styles communs servis au navigateur (`socle.js`, `folkos.js`, `signature.css`)
- `assets/` — logo, favicon, image de partage, logo Roxwood ; `assets/js/` et `assets/css/` — scripts et feuilles de la vitrine ; `assets/img/` — illustrations ; `assets/fonts/`, `assets/vendor/` — polices, bibliothèques
- `server/src/socle/` — socle du serveur ; `server/src/entreprise/` — code métier du site ; `server/src/index.ts` — assemblage
- `server/prisma/schema/` — `socle.prisma` + `entreprise.prisma` ; `server/prisma/migrations/` — migrations des deux
- `server/test/` — tests (`socle-*.test.ts` : socle ; les autres : site)
- `server/deploy/` — configuration nginx ; `compose.yaml` — site, base et sauvegardes ; `compose.override.yaml` — dev
- `docs/` — documentation ; `.claude/skills/` — commandes Claude Code (`/audit`, `/conception`)
