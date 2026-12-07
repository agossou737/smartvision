# frontend

Interface web de Smart Vision : React 19, TypeScript strict, Vite, Tailwind CSS v4, shadcn/ui (radix-nova), thème ASIN. Textes en français par react-i18next (`src/locales/fr`, miroir `[en]` dans `src/locales/en`).

## Démarrer

Prérequis : Node 22, pnpm, la pile de développement lancée (`docker compose --profile sim up -d`, API sur le port 8001, voir [../backend/README.md](../backend/README.md)).

```bash
pnpm install
pnpm dev          # http://localhost:5174, port réservé (strictPort)
```

Vite relaie vers la pile locale : `/api` et `/ws` vers l'API (8001), `/stream` vers WHEP de MediaMTX (8889), `/hls` vers HLS de MediaMTX (8888). La connexion passe par la page Keycloak (`http://127.0.0.1:8180`, realm `smart-vision`, client public `smart-vision-frontend`, PKCE) ; le jeton reste en mémoire.

## Organisation

- `src/api/` : client généré depuis l'OpenAPI du backend (`openapi-fetch`, pas d'Axios), erreurs RFC 9457 en `ApiError`.
- `src/app/` : coque (barre latérale, menu `Sheet` sous 768 px), routes paresseuses, garde de rôle, préférences (thème).
- `src/features/<domaine>/` : un dossier par écran ou domaine (`cameras`, `zones`, `live`, `live-state`, `dashboard`, `ai-settings`, `history`, `alerts`, `users`, `auth`), avec ses requêtes TanStack Query, ses composants et ses tests.
- `src/components/ui/` : composants shadcn, jamais modifiés.
- `src/locales/` : un fichier JSON par domaine ; la clé `cameras.title` vit dans `cameras.json`.

Le client API se régénère quand le backend change :

```bash
pnpm api:export     # écrit src/api/openapi.json depuis le backend
pnpm api:generate   # écrit src/api/schema.d.ts
```

## Vérifier

```bash
pnpm test           # Vitest, Testing Library, MSW
pnpm typecheck
pnpm i18n:check
pnpm build
pnpm e2e            # Playwright sur la vraie pile : parcours et accessibilité (axe)
```

`pnpm e2e` démarre le serveur de développement : arrêter d'abord celui qui tourne sur 5174. Il suppose la pile complète (`--profile sim`), le worker IA installé (`ai-engine/.venv`, modèle dans `models/`) et Google Chrome (le Chromium de Playwright ne décode pas H.264). La mise en place globale :

- ramène la durée de vie des jetons du client `smart-vision-frontend` à 60 s par l'API d'administration de Keycloak (mot de passe lu dans `.env`, jamais affiché), puis la retire à la fin ;
- connecte les comptes de développement `operator`, `admin` et `super-admin` (mots de passe lus dans `infra/keycloak/smart-vision-realm.json`) et enregistre leurs sessions dans `playwright/.auth/` (ignoré par git).

Les parcours nettoient ce qu'ils créent : caméra de test supprimée définitivement par `super-admin`, place `E2E1` supprimée, alerte insérée par `psql` (aucune API ne lève d'alerte avant la phase 10) supprimée.

Contrôles d'interface de l'ASIN, à lancer pour un écran modifié : audit Tailwind (`audit_tailwind.py`), `node scripts/responsive-check.mjs http://localhost:5174 <routes>` avec `STORAGE_STATE=playwright/.auth/<rôle>.json`, spec axe dans `tests/a11y/`, `pnpm i18n:check`, `pnpm typecheck` et `pnpm build`.

## Production

Le proxy devra reproduire les relais de Vite. Pour `/hls`, MediaMTX répond d'abord par une redirection (vérification de cookie) dont l'en-tête `Location` ne porte pas le préfixe : Nginx doit le réécrire (`proxy_redirect / /hls/;`), sinon le lecteur reçoit la page de l'application à la place de la liste de lecture. À traiter avec le déploiement (phase 11).
