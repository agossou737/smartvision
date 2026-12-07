# Interface web (phase 9)

| | |
| --- | --- |
| Application | `frontend/` : React, TypeScript strict, Vite, Tailwind CSS v4, shadcn/ui, thème ASIN (`frontend/src/styles/theme.css`) et couleurs d'état (`frontend/src/styles/states.css`) |
| Langue | Français, via i18n (`fr` source, `en` miroir), règle ASIN 5 |
| Maquettes | `docs/architecture/mockups/ECR-001-tableau-de-bord.html`, `ECR-002-direct.html` (pages statiques locales ; plan dans `mockups/plan.md`) |
| Port de développement | 5174 (`dev-port`) |

## 0. Direction de design

| ECR | Public et ton | Type d'écran | V / M / D | Patron | Élément mémorable | Écarts justifiés |
| --- | --- | --- | --- | --- | --- | --- |
| ECR-001 | Superviseurs et opérateurs d'un parking, en poste devant un écran toute la journée : ils doivent voir d'un coup d'œil où il reste de la place et ce qui demande une action. Ton factuel de salle de contrôle, aucun commentaire. | Dashboard | 2 / 1 / 6 | 4. Dashboard | Le plan des places : chaque place de la caméra est une case colorée par son état (libre, occupée, indisponible), sous le nombre de places libres en grand. | aucun |
| ECR-002 | Opérateurs qui surveillent une ou plusieurs caméras en direct et réagissent aux arrêts et aux alertes. | Dashboard | 2 / 1 / 7 | 4. Dashboard | Le flux annoté occupe l'écran ; le fil des changements d'état, à droite, reprend exactement les couleurs des boîtes de la vidéo. | Densité 7 au lieu de 6 : le fil d'événements est une liste serrée que l'on parcourt des yeux sans défiler. |
| ECR-003, ECR-004, ECR-006, ECR-007, ECR-008, ECR-009, ECR-010 | Administrateurs et superviseurs qui gèrent des caméras, des réglages, un historique, des alertes, des comptes. | Agent back-office | 1 / 1 / 7 | 3. Back-office list and entry | ECR-008 : le nombre d'alertes ouvertes en tête de page ; les autres écrans : le nombre d'éléments de la liste. | aucun |
| ECR-005 | Administrateurs qui dessinent les zones et les places sur une image de la caméra. | Agent back-office | 1 / 1 / 5 | 3. Back-office list and entry | L'image de la caméra, en grand, avec les polygones éditables. | Densité 5 : l'image demande de la place, la liste des zones reste compacte. |

Contrôles anti-clichés (`design-direction.md`), cochés sur les maquettes ECR-001 et ECR-002 :

- [x] 1. Pas de rangée de trois cartes égales : un indicateur dominant, les autres en une seule ligne de chiffres.
- [x] 2. Titres métier (« Places libres », « Alertes à traiter »), aucun « Bienvenue ».
- [x] 3. Pas de vignette répétée : chaque caméra montre sa propre image.
- [x] 4. Aucun dégradé, halo ni ombre colorée.
- [x] 5. Données fictives annoncées comme telles par un bandeau « Maquette, données fictives ».
- [x] 6. Aucun emoji ; chaque icône a une fonction et un libellé.
- [x] 7. Un seul bouton plein par vue.
- [x] 8. Texte aligné à gauche.
- [x] 9. Élément mémorable construit avec les jetons et le contenu.
- [x] 10. Un élément domine chaque section.

## 1. Inventaire des écrans

| ECR | Écran | Rôles | Route |
| --- | --- | --- | --- |
| ECR-001 | Tableau de bord | tous | `/` |
| ECR-002 | Direct (une caméra, grille, plein écran) | tous | `/live`, `/live/:cameraId` |
| ECR-003 | Caméras : liste avec miniature, statut, actions | tous (lecture), ADMIN et SUPER_ADMIN (actions) | `/cameras` |
| ECR-004 | Caméra : création, modification, test de connexion | ADMIN, SUPER_ADMIN | `/cameras/new`, `/cameras/:id` |
| ECR-005 | Zones et places d'une caméra | ADMIN, SUPER_ADMIN | `/cameras/:id/zones` |
| ECR-006 | Configuration IA (globale et par caméra), historique des versions | ADMIN, SUPER_ADMIN | `/settings/ai`, `/cameras/:id/ai` |
| ECR-007 | Historique des véhicules et détail d'une session | tous | `/history`, `/history/:sessionId` |
| ECR-008 | Alertes : liste, détail, prise en charge, résolution | tous | `/alerts`, `/alerts/:id` |
| ECR-009 | Utilisateurs et droits par caméra | SUPER_ADMIN | `/users` |
| ECR-010 | Journal d'audit | SUPER_ADMIN | `/audit` |

La connexion est la page Keycloak (PKCE) ; un compte sans rôle Smart Vision voit une page « Accès refusé ». Les statistiques (Recharts) arrivent en phase 10 avec leurs endpoints.

## 2. Navigation

Barre latérale à gauche sur ordinateur, menu en `Sheet` sous 768 px. Entrées dans l'ordre : Tableau de bord, Direct, Caméras, Historique, Alertes (avec le nombre d'alertes ouvertes), puis pour ADMIN Configuration IA, pour SUPER_ADMIN Utilisateurs et Journal d'audit. En bas : nom de la personne, rôle, choix du thème, déconnexion. Les filtres et la pagination vivent dans l'URL.

## 3. États

Chaque écran a ses quatre états (`data-states-a11y.md`) :

- **Chargement** : squelettes à la forme du contenu.
- **Vide** : une phrase qui dit pourquoi et quoi faire (par exemple « Aucune caméra. Ajoutez la première pour commencer. » avec l'action pour ADMIN).
- **Erreur** : une `Alert` dans le bloc concerné, avec « Réessayer » ; jamais la page entière pour un seul widget.
- **Succès** : le contenu ; les actions confirment par un toast qui reprend le nom de l'action.

Cas propres à la vidéo : flux pas encore reçu (« Le moteur IA n'a pas encore publié ce flux »), caméra désactivée, accès refusé, WebRTC bloqué (repli HLS annoncé).

## 4. Composants

Composants shadcn utilisés (dossier `src/components/ui/`, jamais modifiés) : `Alert`, `AlertDialog`, `Badge`, `Button`, `Checkbox`, `DropdownMenu`, `Field`, `Input`, `Label`, `Select`, `Separator`, `Sheet`, `Skeleton`, `Sonner` (toasts), `Switch`, `Table`, `Textarea`.

Composants métier créés faute de composant shadcn ou de composition qui couvre le besoin :

| Composant | Écran | Justification |
| --- | --- | --- |
| `PolygonCanvas` | ECR-005 | Aucun composant shadcn ne dessine ni n'édite un polygone sur une image ; SVG posé sur la capture, points déplaçables à la souris et au clavier, coordonnées normalisées. |
| `VideoPlayer` | ECR-002 | Lecture WebRTC (WHEP) avec repli HLS (hls.js) et états du flux ; aucun équivalent shadcn. |
| `SpacesMap` | ECR-001 | Plan des places par caméra et par zone avec leur état ; composition de listes et de jetons de couleur, pas de composant shadcn de carte. |
| `EventFeed` | ECR-002 | Fil des changements d'état poussés par WebSocket, aux couleurs des boîtes de la vidéo ; liste ordonnée stylée, sans composant dédié. |
| `CameraThumbnail`, `CameraStatus`, `CameraActions` | ECR-003 | Miniature authentifiée, badge d'état et menu d'actions composés de `Badge`, `DropdownMenu` et `AlertDialog`. |
| `SessionState`, `AlertAction`, `CameraGrants` | ECR-007, ECR-008, ECR-009 | Compositions de `Badge`, `Button`, `Sheet` et `Checkbox` partagées par la liste et le détail. |
