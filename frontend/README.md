# frontend

Tableau de bord de Smart Vision (React, TypeScript strict, Vite, Tailwind v4, shadcn/ui, TanStack Query, react-i18next, keycloak-js). Phase 9a : coque et session Keycloak, liste et formulaire des caméras, direct d'une caméra en WebRTC (WHEP). Les écrans sont spécifiés dans [docs/architecture/ui.md](../docs/architecture/ui.md).

## Prérequis

- Node 26 et pnpm 10.
- PostgreSQL, Keycloak et MediaMTX démarrés depuis la racine (`docker compose up -d`), puis l'API sur `http://127.0.0.1:8001` (voir [backend/README.md](../backend/README.md)).

## Installation

```bash
pnpm install
pnpm exec playwright install chromium   # navigateur des preuves 2 et 3
```

`.env.development` ne contient que des valeurs publiques (toute variable `VITE_` finit dans le bundle) : URL de l'API, de Keycloak et de MediaMTX (`VITE_MEDIAMTX_URL`, par défaut `http://127.0.0.1:8889`). Aucun secret n'y va. Vite ne le lit qu'en mode développement (`pnpm dev`, Playwright) : un build de production reçoit ses `VITE_*` de l'environnement, et `pnpm build` s'arrête en nommant celles qui manquent. `frontend/.env` reste ignoré par git.

## Lancer

```bash
pnpm dev   # http://localhost:5181
```

Le port 5181 est fixe : c'est l'origine que MediaMTX autorise (`MTX_WEBRTCALLOWORIGINS`) et l'adresse de retour du client Keycloak `smart-vision-frontend`. Ouvrir l'application par `http://localhost:5181`, pas par `127.0.0.1`.

## Comptes de développement

Définis dans `infra/keycloak/smart-vision-realm.json`, mot de passe `dev-<nom>` :

| Compte | Rôle | Caméras |
| --- | --- | --- |
| `super-admin` | SUPER_ADMIN | toutes |
| `admin` | ADMIN | celles qu'il a créées ou qu'on lui attribue |
| `supervisor` | SUPERVISOR | aucune attribuée (sert à l'état vide) |
| `operator` | OPERATOR | celles qu'on lui attribue (`PUT /api/v1/users/{id}/cameras`) |

La protection contre la force brute du realm est active : Keycloak refuse une connexion d'un compte pendant qu'une autre du même compte est en cours. Les tests se connectent donc une seule fois par compte.

## Direct d'une caméra

Le lecteur lit `cam_<id>_ai` (annoté) ou `cam_<id>` (brut) en WHEP sur MediaMTX, jeton dans l'en-tête `Authorization`. Pour avoir une image en développement, publier une vidéo et lancer l'analyse comme décrit dans la section « Flux en direct » de [ai-engine/README.md](../ai-engine/README.md).

## Tests et preuves

```bash
pnpm test                       # node:test (types de champs) et Vitest
pnpm lint
python3 ~/.claude/asin-harness/skills/tailwind-v4-responsive/scripts/audit_tailwind.py .   # preuve 1
node scripts/auth-state.mjs http://localhost:5181 admin /tmp/admin.json                    # session pour la preuve 2
STORAGE_STATE=/tmp/admin.json node scripts/responsive-check.mjs http://localhost:5181 /cameras   # preuve 2, serveur lancé
pnpm exec playwright test      # preuve 3, serveur arrêté : Playwright lance le sien
pnpm i18n:check                 # preuve 4
pnpm exec tsc -b --noEmit && pnpm build   # preuve 5
```

`pnpm exec playwright test` passe tous les écrans (ECR-001 à ECR-005) en une commande, sur la pile réelle : `tests/global-setup.ts` se connecte une fois par compte et enregistre la session dans `playwright/.auth/` (ignoré par git), sur un seul worker. Les specs créent des caméras `QA-*` dans la base de développement ; elles y restent.
