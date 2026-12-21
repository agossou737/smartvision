# Conception des écrans, phase 9a

| Rubrique | Valeur |
| --- | --- |
| Projet | Smart Vision |
| Périmètre | Phase 9a : coque applicative, session Keycloak, caméras (liste, création, modification, désactivation), direct d'une caméra |
| Version | 0.1, 2026-12-17 |
| Statut | Validé par le porteur de projet le 2026-12-17 (décisions en section 7) |
| Sources | `docs/01-analyse-fonctionnelle.md` (1.2, F6, F7, 1.6), `docs/02-architecture.md` (2.3, 2.7, 2.11), `backend/app/schemas/cameras.py`, `backend/app/api/v1/cameras.py`, `backend/app/api/v1/me.py`, `backend/README.md` |
| Pile | React, TypeScript strict, Vite, Tailwind v4, shadcn/ui (Radix), React Router, TanStack Query, client `openapi-fetch` généré, react-i18next (`fr` source, `en` miroir), keycloak-js |
| Authentification | OIDC Authorization Code avec PKCE, client public `smart-vision-frontend`, jeton en mémoire uniquement, renouvellement silencieux par keycloak-js |
| Maquettes | Aucune, par décision du 2026-12-17 : revue sur captures des écrans livrés |

## 0. Direction de design

| ECR | Public et ton | Type d'écran | V / M / D | Patron | Élément mémorable | Écarts justifiés |
| --- | --- | --- | --- | --- | --- | --- |
| ECR-001, ECR-002 | Opérateurs et administrateurs qui ouvrent l'outil pour une longue session, souvent sur un poste partagé de salle de supervision : ton sobre et factuel, chaque message d'état dit ce qui se passe et quoi faire. | Back-office agent | 1 / 1 / 7 | 3. Back-office liste et saisie (cadre commun ; les états de session reprennent le bloc vide ou erreur du patron) | Le rôle de la personne connectée écrit en toutes lettres dans l'en-tête ("Opérateur", "Administrateur"), visible de loin sur un écran partagé | ECR-002 : densité sans objet (un seul message par écran), titre court centré autorisé comme un état vide |
| ECR-003 | Administrateurs qui gèrent leurs caméras et opérateurs qui cherchent la caméra à regarder : ton utilitaire, la table d'abord. | Back-office agent | 1 / 1 / 7 | 3. Back-office liste et saisie | Le code de chaque caméra en style `code` en tête de ligne, à côté du nom qui mène directement au direct | Pas de compteur de caméras : la pagination par curseur ne renvoie pas de total ; pas de barre de filtres : l'API n'en propose pas en 9a |
| ECR-004 | Administrateurs qui saisissent ou corrigent une caméra, ponctuellement, avec des identifiants de flux sensibles : ton précis et rassurant sur le traitement de l'adresse. | Back-office agent | 1 / 1 / 5 | 3. Back-office liste et saisie (édition en page dédiée) | Le groupe "Source vidéo" qui affiche l'hôte actuel en style `code` et dit en une phrase que l'adresse complète n'est jamais réaffichée | Densité 5 au lieu de 7 : formulaire d'une dizaine de champs en trois groupes, rempli rarement, où l'espacement aide à repérer le groupe sensible |
| ECR-005 | Opérateurs devant un grand écran pendant des heures, administrateurs qui vérifient une caméra : ton calme, l'image domine, les états du flux sont dits en clair. | Tableau de bord | 1 / 1 / 4 | 4. Tableau de bord (la vidéo tient la place du graphique principal sur toute la largeur) | L'image en direct sur toute la largeur et la hauteur disponibles, avec sous elle le mode du flux écrit en phrase ("Annoté, jusqu'à 10 images par seconde") | Variance 1 : une seule colonne, la vidéo seule en vedette ; densité 4 : pas d'indicateurs en 9a (les compteurs arrivent en phase 10 à côté de la vidéo) |

Contrôles anti-clichés (à cocher sur la passe de détail, contre les maquettes approuvées ; aucune maquette n'existe encore) :

- [ ] 1. Pas de rangée réflexe de trois cartes égales.
- [ ] 2. Pas de titre générique ("Bienvenue sur...").
- [ ] 3. Pas de vignette ou d'icône identique répétée.
- [ ] 4. Pas de dégradé, lueur, ombre colorée ni flou décoratif.
- [ ] 5. Pas de fausse affirmation ni de lorem ipsum.
- [ ] 6. Pas d'emoji ni de pictogramme sans fonction.
- [ ] 7. Jamais deux boutons pleins visibles en même temps.
- [ ] 8. Pas de texte centré au-delà de deux lignes.
- [ ] 9. Pas d'élément mémorable hors système de design.
- [ ] 10. Hiérarchie lisible en plissant les yeux.

## 1. Acteurs, parcours et inventaire

### Acteurs et objectifs

| Acteur | Objectif en 9a |
| --- | --- |
| OPERATOR, SUPERVISOR | Trouver une caméra attribuée et regarder son direct, annoté ou brut, en plein écran |
| ADMIN | Créer, modifier, désactiver ou réactiver les caméras qui lui sont attribuées, vérifier leur direct |
| SUPER_ADMIN | Les mêmes actions sur toutes les caméras |
| Compte sans rôle Smart Vision | Comprendre qu'il n'a pas accès et à qui s'adresser |

### Parcours

| Id | Acteur | Objectif | Étapes | Résultat |
| --- | --- | --- | --- | --- |
| P1 | Opérateur | Surveiller une caméra | Ouverture, connexion Keycloak, liste des caméras, clic sur le nom, direct annoté, plein écran | Image annotée en plein écran |
| P2 | Opérateur | Voir l'image quand l'analyse est arrêtée | Direct annoté "Flux indisponible", bouton "Voir le flux brut" | Image brute à la cadence d'origine |
| P3 | Administrateur | Ajouter une caméra | Liste, "Ajouter une caméra", formulaire, "Enregistrer" | Caméra créée, direct brut ouvert pour vérifier l'image |
| P4 | Administrateur | Changer l'adresse d'une caméra (mot de passe RTSP changé) | Liste, "Modifier", nouvelle adresse saisie, "Enregistrer" | Adresse remplacée, seul l'hôte reste affiché |
| P5 | Administrateur | Arrêter puis reprendre une caméra | Liste, "Désactiver", confirmation ; plus tard "Réactiver" | Badge "Désactivée" puis "Active" |
| P6 | Compte sans rôle | Accéder à l'outil | Connexion Keycloak, écran "Accès non autorisé", "Se déconnecter" | Retour à la page de connexion |
| P7 | Opérateur en longue session | Rester connecté | Jeton renouvelé sans interruption ; à la fin de la session Keycloak, écran "Session expirée", "Se reconnecter" | Retour sur la même page après reconnexion |

### Inventaire des écrans

| Id | Nom | Route | Acteurs | Parcours |
| --- | --- | --- | --- | --- |
| ECR-001 | Coque applicative et navigation | toutes, `*` pour "Page introuvable" | Tous les rôles | P1 à P7 |
| ECR-002 | États de session | aucune (remplace la coque) | Tous, compte sans rôle | P6, P7 |
| ECR-003 | Liste des caméras | `/cameras` (et `/` redirige ici en 9a) | Tous les rôles | P1, P3, P4, P5 |
| ECR-004 | Formulaire caméra (création, modification) | `/cameras/new`, `/cameras/:id/edit` | SUPER_ADMIN, ADMIN | P3, P4 |
| ECR-005 | Direct d'une caméra | `/cameras/:id/live?stream=ai\|raw` | Tous les rôles | P1, P2, P3 |

### Hors périmètre 9a

Ces écrans relèvent de la phase 9b ou 10 et ne sont pas spécifiés ici : grille de directs, éditeur de zones, places et lignes, alertes, historique des véhicules, utilisateurs et droits par caméra, paramètres IA, tableau de bord et compteurs temps réel (WebSocket), statistiques. Ne sont pas non plus en 9a : statut ONLINE / OFFLINE et miniature des caméras (pas de signaux de vie avant la phase 10), test de connexion, suppression définitive (SUPER_ADMIN), repli HLS, journal d'audit.

La navigation est une liste d'entrées déclarées avec leur route et les rôles autorisés : la 9a n'en déclare qu'une ("Caméras"). Chaque phase suivante ajoute ses entrées avec leurs routes. Aucune entrée grisée ni "Bientôt disponible" : pas de lien mort.

## 2. Navigation

| De | Déclencheur | Vers |
| --- | --- | --- |
| Toute URL, non connecté | Chargement | Keycloak (redirection), puis l'URL demandée |
| Retour de Keycloak | `GET /api/v1/me` répond 200 | ECR-001 avec la route demandée (`/` mène à ECR-003) |
| Retour de Keycloak | `GET /api/v1/me` répond 403 | ECR-002 "Accès non autorisé" |
| ECR-001 | Entrée "Caméras" de la navigation | ECR-003 |
| ECR-001 | Menu utilisateur, "Se déconnecter" | Déconnexion Keycloak, puis page de connexion |
| ECR-003 | Clic sur le nom d'une caméra, ou action "Voir le direct" | ECR-005 (flux annoté) |
| ECR-003 | "Ajouter une caméra" (rédacteurs) | ECR-004 création |
| ECR-003 | Action "Modifier" (rédacteurs) | ECR-004 modification |
| ECR-003 | Action "Désactiver", confirmation | ECR-003, ligne "Désactivée" |
| ECR-003 | Action "Réactiver" | ECR-003, ligne "Active" |
| ECR-003 | "Page suivante" | ECR-003 avec `?cursor=` |
| ECR-004 création | "Enregistrer" réussi | ECR-005 en flux brut (`?stream=raw`), pour vérifier l'image |
| ECR-004 modification | "Enregistrer" réussi | ECR-003 |
| ECR-004 | "Annuler" | Page précédente, ECR-003 à défaut |
| ECR-005 | Lien "Caméras" | ECR-003 |
| ECR-005 | "Modifier la caméra" (rédacteurs) | ECR-004 modification |
| Tout écran | Échec du renouvellement du jeton | ECR-002 "Session expirée" |
| ECR-002 "Session expirée" | "Se reconnecter" | Keycloak, puis la page quittée |

### Les quatre états par écran

| Écran | Chargement | Vide | Erreur | Succès |
| --- | --- | --- | --- | --- |
| ECR-001 | Squelette de l'en-tête et de la barre latérale pendant `GET /me` | Sans objet (au moins une entrée par rôle) ; route inconnue : "Page introuvable" | Délégué à ECR-002 | Coque, navigation filtrée par rôle, page demandée |
| ECR-002 | "Connexion à Smart Vision..." pendant l'initialisation de keycloak-js | Sans objet | Keycloak ou API injoignable : message et "Réessayer" | Sans objet (l'écran disparaît dès que la session est valide) |
| ECR-003 | Lignes squelettes (cartes sous 768 px) | Aucune caméra : message selon le rôle | `Alert` destructive et "Réessayer" au-dessus de la table | Table des caméras |
| ECR-004 | Squelette du formulaire (modification) | Sans objet ; caméra absente : "Caméra introuvable" | Résumé d'erreurs, erreurs par champ, `Alert` serveur | Toast, puis navigation |
| ECR-005 | Squelette 16:9 et "Connexion au flux..." | "Caméra désactivée" ; "Flux indisponible" | Accès refusé ; connexion perdue avec reconnexion ; caméra introuvable | Vidéo en direct |

## 3. Règles métier

| Id | Règle | Source |
| --- | --- | --- |
| RM-001 | SUPER_ADMIN et ADMIN créent, modifient, désactivent et réactivent les caméras ; SUPERVISOR et OPERATOR sont en lecture seule. Les actions d'écriture ne sont affichées qu'aux rôles qui peuvent les exécuter ; les rôles viennent de `GET /api/v1/me`, pas du décodage du jeton. | 1.2, `CAMERA_WRITERS` |
| RM-002 | Un utilisateur autre que SUPER_ADMIN ne voit que ses caméras attribuées (un ADMIN ne peut donc agir que sur celles-ci). Une caméra non attribuée ou inexistante répond 404 et s'affiche "Caméra introuvable", sans distinguer les deux cas. | 1.2, `camera_for` |
| RM-003 | Un compte sans rôle Smart Vision, ou désactivé, reçoit 403 sur `GET /me` : écran "Accès non autorisé", aucune donnée affichée. | `authenticate` |
| RM-004 | Code caméra : 1 à 40 caractères parmi lettres sans accent, chiffres, `-` et `_` ; unique (409) ; non modifiable après création. | `CameraCreate.code` |
| RM-005 | Nom : 1 à 120 caractères, obligatoire. | `CameraCreate.name` |
| RM-006 | Source RTSP : adresse `rtsp://` ou `rtsps://` avec un hôte et, s'il est présent, un port valide ; 2 000 caractères au plus pour tout type de source. | `check_source` |
| RM-007 | L'adresse de la source est en écriture seule : jamais réaffichée, ni dans un formulaire, ni dans un message, ni dans un journal. Seul `host` (hôte et port, RTSP uniquement) est montré. En modification, un champ vide conserve l'adresse actuelle ; changer le type de source exige une nouvelle adresse. | F6, 2.7, `update_camera` |
| RM-008 | Lieu 200 caractères au plus, type de caméra 60, description 2 000 ; tous facultatifs. | `CameraFields` |
| RM-009 | Largeur et hauteur : entiers supérieurs à 0 ; cadence de la source : nombre supérieur à 0 et au plus égal à 240 ; facultatifs. | `CameraFields` |
| RM-010 | La désactivation est réversible (`DELETE` sans `permanent`) : la caméra reste listée avec le badge "Désactivée" et son direct n'est pas demandé. La réactivation passe par `PATCH { is_enabled: true }`. | `delete_camera` |
| RM-011 | Deux flux par caméra : annoté `cam_<id>_ai`, à la cadence d'analyse (10 images par seconde au plus), et brut `cam_<id>`, à la cadence d'origine. La lecture est autorisée par le backend (jeton valide et droit sur la caméra). | 2.11 phase 8, 2.3 |
| RM-012 | Le jeton reste en mémoire ; il est envoyé dans l'en-tête `Authorization` des appels API et de la requête WHEP, jamais dans une URL. | 2.3, 2.7 |

## 4. Écrans

### ECR-001 Coque applicative et navigation

- **But** : cadre commun de toutes les pages connectées, navigation filtrée par rôle, identité et déconnexion.
- **Acteurs** : tous les rôles. **Entrée** : session valide (`GET /me` 200). **Sorties** : pages de la navigation, déconnexion.
- **Éléments** :
  - lien d'évitement "Aller au contenu", premier élément focalisable ;
  - `Sidebar` (repliable en icônes sur bureau, choix mémorisé) : nom du produit "Smart Vision", `SidebarMenu` avec l'entrée "Caméras" (icône et texte), entrée active marquée par `aria-current="page"` ;
  - en-tête : `SidebarTrigger` ("Afficher ou masquer le menu"), titre de la page courante, à droite le menu utilisateur (`DropdownMenu`) dont le déclencheur affiche le nom (`display_name`, à défaut `username`) et le rôle en texte ; le menu contient le rôle et "Se déconnecter" ;
  - libellés de rôle : SUPER_ADMIN "Super administrateur", ADMIN "Administrateur", SUPERVISOR "Superviseur", OPERATOR "Opérateur" ; plusieurs rôles : le plus élevé est affiché ;
  - `Toaster` (Sonner) monté une fois ;
  - route inconnue : bloc `Empty` "Page introuvable", "Cette adresse ne correspond à aucune page de Smart Vision.", lien "Retour aux caméras".
- **États** : chargement, squelette de la barre latérale et de l'en-tête pendant `GET /me` ; vide, sans objet ; erreur, délégué à ECR-002 ; succès, coque et page.
- **Sous 768 px** : la barre latérale devient un `Sheet` ouvert par `SidebarTrigger` (cible de 44 px) et se ferme après un choix ; le déclencheur du menu utilisateur n'affiche que l'initiale avec un `aria-label` "Menu de <nom>, <rôle>".
- **Accessibilité** : à chaque changement de route, le focus va sur le `h1` de la page et `document.title` devient "<page> | Smart Vision" ; l'en-tête collant ne masque jamais l'élément focalisé (marge de défilement égale à sa hauteur, WCAG 2.4.11) ; `<html lang>` suit la langue active.

### ECR-002 États de session

- **But** : dire clairement pourquoi l'application n'est pas utilisable et proposer une seule action.
- **Acteurs** : tous, compte sans rôle. **Entrée** : initialisation de keycloak-js, `GET /me`, échec de renouvellement du jeton. **Sortie** : l'action de chaque état.
- **Éléments** : page pleine sans coque, bloc `Empty` avec titre (`h1`), une phrase, un bouton principal ; "Smart Vision" en tête de page.

| État | Déclencheur | Titre | Texte | Action |
| --- | --- | --- | --- | --- |
| Connexion | Initialisation de keycloak-js, retour de Keycloak, `GET /me` en cours | "Connexion à Smart Vision..." | aucun | aucune (`role="status"`) |
| Service de connexion injoignable | Échec d'initialisation de keycloak-js | "Le service de connexion ne répond pas" | "Smart Vision ne peut pas joindre le service d'authentification. Réessayez dans un instant ; si le problème persiste, prévenez l'équipe d'exploitation." | "Réessayer" |
| API injoignable | `GET /me` en échec réseau ou 5xx | "Smart Vision ne répond pas" | "Le serveur de l'application ne répond pas. Réessayez dans un instant ; si le problème persiste, prévenez l'équipe d'exploitation." | "Réessayer" |
| Accès non autorisé (RM-003) | `GET /me` répond 403 | "Accès non autorisé" | "Le compte <username> n'a pas accès à Smart Vision, ou il a été désactivé. Demandez un accès à un administrateur." | "Se déconnecter" |
| Session expirée | Le renouvellement silencieux échoue (session Keycloak terminée) | "Votre session a expiré" | "Pour continuer, reconnectez-vous. Vous reviendrez sur la page que vous consultiez." | "Se reconnecter" |

- **États** : chargement, l'état "Connexion" ; vide, sans objet ; erreur, les trois états d'erreur ci-dessus ; succès, l'écran laisse place à ECR-001.
- **Comportement** : à l'expiration de la session, la page courante est démontée (un direct en cours s'arrête) et le jeton en mémoire est effacé ; le retour se fait sur l'URL quittée.
- **Sous 768 px** : bouton pleine largeur, texte aligné à gauche.
- **Accessibilité** : le focus va sur le titre à l'apparition de l'écran ; les états d'erreur sont annoncés (`role="alert"`) ; l'état "Connexion" en `role="status"`, jamais plus de 300 ms sans texte.

### ECR-003 Liste des caméras

- **But** : retrouver une caméra, ouvrir son direct, et pour les rédacteurs la gérer.
- **Acteurs** : tous. **Entrées** : navigation, `/`, retours d'ECR-004 et ECR-005. **Sorties** : ECR-005, ECR-004.
- **Appel** : `GET /api/v1/cameras?limit=50&cursor=` ; clé de requête `["cameras", "list", cursor]` ; le curseur vit dans l'URL.
- **Éléments** :
  - `h1` "Caméras" ; à droite, pour les rédacteurs (RM-001), le bouton principal "Ajouter une caméra" ;
  - `Table`, colonnes : Code (`font-mono`, en tête de ligne), Nom (lien vers ECR-005), Source (libellé du type, puis `host` en `font-mono` pour RTSP), Lieu, Activation (`Badge` "Active" ou "Désactivée", toujours avec son texte), Actions ;
  - en-tête collant à partir de 1280 px seulement : en dessous, le conteneur vendorisé de `Table` défile horizontalement ; on le règle depuis l'appel (`*:data-[slot=table-container]:overflow-visible`), sans modifier `components/ui/` ;
  - libellés de type : RTSP "Caméra IP (RTSP)", FILE "Fichier vidéo", WEBCAM "Webcam" ;
  - colonne Actions, rédacteurs seulement : `DropdownMenu` dont le déclencheur porte le texte masqué "Actions pour <nom>", avec "Voir le direct", "Modifier", puis "Désactiver" ou "Réactiver" ; les lecteurs n'ont pas de colonne Actions (le nom suffit) ;
  - "Désactiver" ouvre l'`AlertDialog` "Désactiver la caméra <nom> ?", texte "L'analyse et le direct de cette caméra s'arrêtent pour tous les utilisateurs. Vous pourrez la réactiver depuis cette liste.", boutons "Désactiver" et "Annuler" ;
  - "Réactiver" agit sans confirmation (`PATCH { is_enabled: true }`) ;
  - pagination : "Page suivante" quand `next_cursor` existe, "Revenir au début" quand un curseur est dans l'URL ; la page précédente passe par le retour du navigateur.
- **États** :
  - chargement : 5 lignes squelettes ;
  - vide, rédacteur : `Empty` "Aucune caméra", "Ajoutez une première caméra pour afficher son direct et lancer l'analyse.", bouton "Ajouter une caméra" (il remplace celui de l'en-tête, masqué) ;
  - vide, lecteur : `Empty` "Aucune caméra ne vous est attribuée", "Demandez à un administrateur de vous donner accès aux caméras que vous devez surveiller." (pas d'action possible) ;
  - erreur : `Alert` destructive "La liste des caméras n'a pas pu être chargée." et "Réessayer" ; erreur d'une action : toast d'erreur "La caméra n'a pas pu être désactivée. Réessayez." (ou "réactivée"), 404 sur action : toast "Caméra introuvable" et rechargement de la liste ;
  - succès : la table ; toasts "Caméra désactivée." et "Caméra réactivée." ; la liste est invalidée après chaque action.
- **Sous 768 px** : une `Card` par caméra : nom (lien, `h2` de la carte), code en `font-mono`, source et lieu en style `small`, badge d'activation, menu d'actions en bas à droite (cible de 44 px) ; "Ajouter une caméra" pleine largeur sous le titre.
- **Accessibilité** : la table a une légende masquée "Liste des caméras" ; après une désactivation, le focus revient sur le déclencheur du menu de la ligne ; le badge n'est jamais le seul signal (texte "Désactivée").

### ECR-004 Formulaire caméra

- **But** : créer une caméra ou modifier ses informations et sa source, sans jamais réafficher l'adresse.
- **Acteurs** : SUPER_ADMIN, ADMIN (RM-001). **Entrées** : ECR-003, ECR-005. **Sorties** : ECR-005 (après création), ECR-003 (après modification ou annulation).
- **Appels** : création `POST /api/v1/cameras` ; modification `GET /api/v1/cameras/{id}` puis `PATCH` avec les seuls champs modifiés ; un lecteur qui ouvre la route voit `Empty` "Action réservée aux administrateurs", "Votre rôle permet de consulter les caméras, pas de les modifier.", lien "Retour aux caméras".
- **Éléments** : `h1` "Ajouter une caméra" ou "Modifier la caméra <nom>" ; trois `FieldSet` ; barre d'actions avec "Enregistrer" (principal) à gauche de "Annuler" (`outline`) ; un seul envoi à la fois (bouton désactivé et libellé "Enregistrement..." pendant la requête).

Les données de ce formulaire ne figurent pas au catalogue de `forms-ux.md` (ni NPI, ni téléphone, ni montant). Quatre types projet sont proposés, à ajouter à `src/lib/inputs.ts` avec leur test :

| Type projet | Attributs | Nettoyage à la saisie (et garde `beforeinput`) | Affichage |
| --- | --- | --- | --- |
| `cameraCode` | `inputMode="text" autoComplete="off" autoCapitalize="off" spellCheck=false` | lettres sans accent, chiffres, `-`, `_` ; coupé à 40 | `font-mono` |
| `sourceUrl` | `inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck=false` | espaces de début et de fin retirés | `font-mono` |
| `integer` | `inputMode="numeric" pattern="[0-9]*" autoComplete="off"` | chiffres seulement, coupé à 5 | tel que saisi |
| `decimal` | `inputMode="decimal" autoComplete="off"` | chiffres et un séparateur, la virgule devient un point, coupé à 6 | tel que saisi |

Les autres champs sont du texte libre (`Input` ou `Textarea`, sans nettoyage).

**Groupe 1, `FieldLegend` "Identification"**

| Champ (`id`) | Libellé | Type | Aide sous le libellé | Règle | Message d'erreur |
| --- | --- | --- | --- | --- | --- |
| `code` | Code | `cameraCode` ; en modification, texte en lecture seule (`font-mono`) avec la mention "Le code ne peut plus être modifié." | "Identifiant court et unique, par exemple PARKING-NORD-01. Lettres sans accent, chiffres, tirets et tirets bas." | RM-004 | vide : "Saisissez le code de la caméra." ; format : "Le code ne peut contenir que des lettres sans accent, des chiffres, des tirets et des tirets bas." ; 409 : "Ce code est déjà utilisé par une autre caméra." |
| `name` | Nom | texte, `Input` | "Nom affiché aux opérateurs, par exemple Parking nord, entrée." | RM-005 | vide : "Saisissez le nom de la caméra." ; trop long : "Le nom ne doit pas dépasser 120 caractères." |
| `location` | Lieu (facultatif) | texte, `Input` | "Bâtiment, niveau ou repère sur site." | RM-008 | "Le lieu ne doit pas dépasser 200 caractères." |
| `description` | Description (facultatif) | texte, `Textarea` | "Ce que la caméra filme et toute information utile aux opérateurs." | RM-008 | "La description ne doit pas dépasser 2 000 caractères." |

**Groupe 2, `FieldLegend` "Source vidéo"**

Phrase sous la légende : "L'adresse de la source peut contenir un identifiant et un mot de passe. Elle est chiffrée et n'est jamais réaffichée : seul l'hôte reste visible." En modification, ligne "Source actuelle :" suivie du type et, pour RTSP, de `host` en style `code` (pour FILE et WEBCAM : "adresse non affichée").

| Champ (`id`) | Libellé | Type | Aide sous le libellé | Règle | Message d'erreur |
| --- | --- | --- | --- | --- | --- |
| `source_type` | Type de source | `Select` : "Caméra IP (RTSP)", "Fichier vidéo", "Webcam" | aucune | RM-006, RM-007 | vide : "Choisissez le type de source." |
| `source_url` | Création : "Adresse de la source". Modification : "Nouvelle adresse de la source (facultatif)" | `sourceUrl`, jamais prérempli | selon le type, RTSP : "Par exemple rtsp://192.168.1.20:554/flux1, avec identifiant et mot de passe si la caméra les exige." ; fichier : "Chemin du fichier MP4 sur le serveur d'analyse, par exemple /data/videos/parking.mp4." ; webcam : "Numéro ou chemin du périphérique, par exemple 0 ou /dev/video0." ; en modification, ajouter "Laissez vide pour conserver l'adresse actuelle." | RM-006, RM-007 | vide en création : "Saisissez l'adresse de la source." ; vide alors que le type a changé : "Saisissez la nouvelle adresse : elle est obligatoire quand le type de source change." ; schéma ou hôte RTSP : "L'adresse doit commencer par rtsp:// ou rtsps:// et contenir un hôte, par exemple rtsp://192.168.1.20:554/flux1." ; port : "Le port de l'adresse n'est pas valide : indiquez un nombre entre 1 et 65535." ; trop longue : "L'adresse ne doit pas dépasser 2 000 caractères." |

En modification, le libellé perd "(facultatif)" et le champ devient obligatoire dès que le type de source change. Après un envoi, réussi ou non, le champ est vidé de l'état du formulaire et rien n'est conservé dans le stockage du navigateur.

**Groupe 3, `FieldLegend` "Caractéristiques techniques (facultatif)"**

| Champ (`id`) | Libellé | Type | Aide sous le libellé | Règle | Message d'erreur |
| --- | --- | --- | --- | --- | --- |
| `camera_type` | Modèle ou type (facultatif) | texte, `Input` | "Par exemple dôme, bullet, PTZ." | RM-008 | "Le type ne doit pas dépasser 60 caractères." |
| `width` | Largeur en pixels (facultatif) | `integer` | "Par exemple 1920." | RM-009 | "Saisissez un nombre entier supérieur à 0." |
| `height` | Hauteur en pixels (facultatif) | `integer` | "Par exemple 1080." | RM-009 | "Saisissez un nombre entier supérieur à 0." |
| `fps` | Cadence de la source en images par seconde (facultatif) | `decimal` | "Cadence d'origine de la caméra, par exemple 25." | RM-009 | "Saisissez une cadence supérieure à 0 et au plus égale à 240." |

En modification, vider un champ facultatif envoie `null` (la valeur est effacée).

- **Validation** : à la sortie du champ, puis à chaque changement une fois l'erreur affichée ; résumé d'erreurs `Alert` "Corrigez les champs suivants" en tête du formulaire (plus de trois champs), un lien par champ, focus sur le résumé après un envoi refusé.
- **Erreurs serveur** : 422 avec `errors[].field` associé au champ (`body.code` vers `code`, etc.) et message du tableau ci-dessus selon `errors[].rule` ; 422 sans champ reconnu (règle de `update_camera`) : affecté à `source_url` quand il porte sur la source, sinon `Alert` "L'enregistrement a échoué. Vérifiez les champs puis réessayez." ; 409 : erreur du champ `code` ; 403 : `Alert` "Votre rôle ne permet pas de modifier cette caméra." ; 404 : état "Caméra introuvable" ; réseau ou 5xx : `Alert` "Le serveur ne répond pas. Vos saisies sont conservées ; réessayez dans un instant." Le texte des réponses serveur (`detail`, anglais) n'est jamais affiché.
- **États** : chargement, squelette des trois groupes (modification) ; vide, sans objet, et 404 au chargement : `Empty` "Caméra introuvable", "Cette caméra n'existe pas ou ne vous est pas attribuée.", lien "Retour aux caméras" (RM-002) ; erreur, ci-dessus ; succès, toast "Caméra créée." puis ECR-005 en flux brut, ou toast "Modifications enregistrées." puis ECR-003.
- **Sous 768 px** : une colonne, champs pleine largeur avec `min-h-11` ; largeur et hauteur l'une sous l'autre ; "Enregistrer" pleine largeur, "Annuler" en lien sous lui. Sur bureau, largeur et hauteur côte à côte, formulaire limité à une colonne de lecture.
- **Accessibilité** : chaque champ a son libellé lié, son aide en `aria-describedby` et `aria-invalid` en erreur ; l'aide de `source_url` change avec le type et reste liée ; le changement de type n'efface pas la saisie.

### ECR-005 Direct d'une caméra

- **But** : regarder une caméra en direct, annotée ou brute, en plein écran, et comprendre en clair pourquoi l'image manque.
- **Acteurs** : tous (RM-002). **Entrées** : ECR-003, ECR-004 après création, lien direct. **Sorties** : ECR-003, ECR-004 (rédacteurs).
- **Appels** : `GET /api/v1/cameras/{id}` (nom, code, lieu, activation) ; lecture WHEP `POST <VITE_MEDIAMTX_URL>/<chemin>/whep` (par défaut `http://127.0.0.1:8889`) avec le jeton en en-tête (RM-012), chemin `cam_<id>_ai` ou `cam_<id>` (RM-011) ; à la sortie de la page ou au changement de flux, la session WHEP est fermée.
- **Éléments** :
  - lien "Caméras" (retour), `h1` nom de la caméra, code en style `code`, lieu en style `small` ; pour les rédacteurs, lien `outline` "Modifier la caméra" ;
  - le lecteur (`WhepPlayer`) : vidéo muette, sans contrôles natifs, image entière visible (bandes sur fond `muted` si le format diffère), occupant toute la largeur et la hauteur disponibles sous l'en-tête, sans défilement sur grand écran ;
  - sous le lecteur, `ToggleGroup` à choix unique, `aria-label` "Flux affiché" : "Annoté" (par défaut) et "Brut" ; le choix est dans l'URL (`?stream=ai` ou `raw`) ;
  - phrase sous le sélecteur, selon le flux : "Annoté, jusqu'à 10 images par seconde : boîtes, numéros et états des véhicules à la cadence d'analyse." ou "Brut, cadence d'origine de la caméra, sans annotation." ;
  - bouton `outline` "Plein écran" / "Quitter le plein écran" (API Fullscreen sur le conteneur du lecteur, états compris ; Échap quitte) ;
  - indication "En direct" (`Badge` avec texte) en haut à gauche de l'image quand elle joue, dans la région `role="status"` du lecteur.
- **États du lecteur** (un seul affiché à la fois, dans le cadre du lecteur, `role="status"` sauf mention) :

| État | Déclencheur | Texte | Actions |
| --- | --- | --- | --- |
| Connexion | Ouverture, changement de flux, nouvelle tentative | Squelette 16:9 et "Connexion au flux..." | aucune |
| Lecture | Première image reçue | Vidéo, badge "En direct" | sélecteur, plein écran |
| Flux indisponible | WHEP répond 404 (caméra ou moteur d'analyse arrêté) | Titre "Flux indisponible". Annoté : "Le moteur d'analyse ne publie pas ce flux pour le moment. Le flux brut est peut-être disponible." Brut : "La caméra ne transmet pas d'image pour le moment. Vérifiez qu'elle est allumée et joignable." Puis "Nouvelle tentative automatique toutes les 15 secondes." | "Réessayer" (principal) ; en annoté, "Voir le flux brut" (`outline`) |
| Accès refusé | WHEP répond 401 ou 403 après un renouvellement forcé du jeton et un nouvel essai | Titre "Accès au flux refusé", "Votre compte n'est pas autorisé à voir le direct de cette caméra. Contactez un administrateur." (`role="alert"`) | "Retour aux caméras" ; aucune nouvelle tentative automatique |
| Connexion perdue | Échec réseau, réponse 5xx, délai de 10 s dépassé, échec ICE, connexion WebRTC interrompue plus de 5 s pendant la lecture | Titre "Connexion au flux perdue", "Nouvelle tentative dans <n> secondes." (attentes 1, 2, 4, 8, 16 puis 30 s) | "Réessayer maintenant" (principal) |
| Caméra désactivée | `is_enabled` faux (RM-010) ; aucune requête WHEP | Titre "Caméra désactivée", "Le direct et l'analyse de cette caméra sont arrêtés." Rédacteurs : "Vous pouvez la réactiver depuis la liste des caméras." | "Retour aux caméras" |

- **Jeton** : keycloak-js renouvelle le jeton avant chaque requête WHEP s'il expire dans moins de 30 s ; une session WebRTC établie n'est pas coupée par l'expiration du jeton ; un échec de renouvellement mène à ECR-002 "Session expirée". Les nouvelles tentatives automatiques s'arrêtent tant que l'onglet est masqué et reprennent à son retour.
- **États de la page** : chargement, squelette de l'en-tête et du lecteur pendant `GET /cameras/{id}` ; vide, "Caméra désactivée" ; erreur, 404 : `Empty` "Caméra introuvable", "Cette caméra n'existe pas ou ne vous est pas attribuée.", lien "Retour aux caméras" (RM-002), autre échec : `Alert` destructive "Les informations de la caméra n'ont pas pu être chargées." et "Réessayer", plus les états d'erreur du lecteur ; succès, lecture.
- **Sous 768 px** : lecteur pleine largeur au format 16:9 ; sélecteur pleine largeur puis bouton "Plein écran" pleine largeur sous la vidéo ; "Modifier la caméra" passe sous le titre ; code et lieu sous le nom. Le plein écran est l'usage conseillé en paysage.
- **Accessibilité** : la vidéo porte `aria-label` "Direct de la caméra <nom>, flux annoté" (ou brut) ; pas de piste son, donc pas de sous-titres (WCAG 1.2.4 sans objet) ; les états de véhicule incrustés ont un texte ("[Parked]") en plus de leur couleur (F1) ; le changement d'état du lecteur est annoncé une fois, le décompte de reconnexion n'est pas annoncé à chaque seconde ; en plein écran, le focus reste sur le bouton et les états restent visibles ; le mouvement de la vidéo est l'information même (exception "essentielle" de WCAG 2.2.2), on la quitte par le lien de retour.

## 5. Composants

| Composant | Origine | Recherche shadcn | Justification |
| --- | --- | --- | --- |
| Sidebar, Sheet, Tooltip | shadcn | Sidebar | Navigation repliable sur bureau, tiroir sous 768 px (ECR-001) |
| DropdownMenu | shadcn | Dropdown Menu | Menu utilisateur (ECR-001), actions de ligne (ECR-003) |
| Button, Badge, Skeleton, Alert, Empty, Separator | shadcn | mêmes noms | Actions, activation, chargement, erreurs, états vides (tous écrans) |
| Sonner | shadcn | Sonner | Confirmations et erreurs d'action |
| Table, Card | shadcn | Table, Card | Liste sur bureau, cartes sous 768 px (ECR-003) |
| AlertDialog | shadcn | Alert Dialog | Confirmation de désactivation (ECR-003) |
| Field, Input, Textarea, Select | shadcn | Field, Input, Textarea, Select | Formulaire caméra (ECR-004) |
| ToggleGroup | shadcn | Toggle Group | Choix du flux annoté ou brut (ECR-005) |
| AppShell, NavMain, UserMenu | composition (Sidebar, DropdownMenu) | Sidebar | Coque et navigation déclarée par rôle (ECR-001) |
| SessionStateScreen | composition (Empty, Button) | Empty | Les cinq états de session (ECR-002) |
| CameraTable, CameraCardList | composition (Table, Card, Badge, DropdownMenu) | Table, Data Table | Liste des caméras par taille d'écran (ECR-003) |
| CameraSourceLabel | composition (texte, `font-mono`) | Badge | Type de source et hôte, jamais l'adresse (RM-007) |
| DisableCameraDialog | composition (AlertDialog) | Alert Dialog | Désactivation confirmée (RM-010) |
| CameraForm | composition (Field, Input, Textarea, Select, Alert) | Field | Création et modification (ECR-004) |
| StreamStatePanel | composition (titre `h2`, Button, Skeleton) | Empty | États du lecteur dans son cadre (ECR-005) ; texte aligné à gauche plutôt qu'`Empty`, centré, car les messages dépassent deux lignes (contrôle anti-cliché 8) |
| WhepPlayer | créé | Aspect Ratio, Skeleton, Card : aucun lecteur vidéo ni signalisation WebRTC | Lecture WHEP par `RTCPeerConnection` natif (offre SDP, réponse, fermeture de la ressource), classement des échecs (404, 401/403, réseau, ICE), reconnexion avec attente ; aucune bibliothèque ajoutée (2.3). Construit autour d'un élément `video`, états rendus par StreamStatePanel |

## 6. Accessibilité

Socle WCAG 2.2 AA de `data-states-a11y.md` sur chaque écran, en plus de ce que donne Radix :

- libellé visible et lié pour chaque champ, aide hors du placeholder, "(facultatif)" au lieu d'astérisques ;
- focus visible partout ; ordre de focus égal à l'ordre de lecture ; focus sur le `h1` après chaque changement de route ; élément focalisé jamais masqué par l'en-tête collant (2.4.11) ;
- couleur jamais seule : badges avec texte, erreurs avec texte, états du lecteur avec titre ;
- contrastes des paires du thème ASIN ; aucune couleur hors jetons ;
- régions vivantes : erreurs bloquantes en `role="alert"`, états du lecteur et confirmations en `role="status"` ;
- cibles de 44 px sous 768 px (`min-h-11` sur `Button` et `Input` à l'appel) ;
- icônes seules avec `aria-label` ou texte masqué (déclencheurs de menu, `SidebarTrigger`) ;
- aucune animation ajoutée (mouvement 1) ; `prefers-reduced-motion` respecté par défaut ;
- pas de raccourci clavier à une touche (2.1.4) ;
- page de connexion Keycloak : collage et gestionnaires de mots de passe autorisés (3.3.8), à vérifier sur le thème du realm ;
- dette 3.1.2 : le texte masqué du bouton de fermeture du `Sheet` vendorisé est en anglais ("Close") ; `components/ui/` n'est pas modifiable, à corriger à la prochaine mise à jour du composant.

## 7. Décisions (validées le 2026-12-17)

1. Sources FILE et WEBCAM conservées : leur flux passe par un publieur sur le chemin par défaut de MediaMTX ; seules les caméras RTSP ont un chemin configuré par le backend.
2. Réactivation proposée dans la liste (`PATCH { is_enabled: true }`).
3. Désactivation confirmée par un `AlertDialog`, parce qu'elle coupe le direct de tous les opérateurs.
4. Direct d'une caméra désactivée : aucune requête WHEP, état "Caméra désactivée" ; le backend refuse de toute façon la lecture d'une caméra désactivée.
5. Après création, ouverture du direct en flux brut pour vérifier l'image.
6. "Flux indisponible" : nouvelle tentative toutes les 15 s, sans limite, onglet visible seulement.
7. Expiration de la session Keycloak : la page est démontée et le direct s'arrête.
8. Adresse de la source masquée par défaut (champ texte masqué en CSS avec bouton "Afficher", jamais de type mot de passe : le navigateur proposerait d'enregistrer ou de préremplir les identifiants ; masquage pris en charge à partir de Firefox 114).
9. Pas de sélecteur de langue en 9a : interface en français, miroir `en` tenu pour la vérification i18n.
10. Types projet `cameraCode`, `sourceUrl`, `integer`, `decimal` ajoutés à `src/lib/inputs.ts`.
11. Pagination "Page suivante" avec curseur dans l'URL, retour par le navigateur.
12. WHEP seul en 9a, sans repli HLS.
13. Vidéo en direct exemptée du critère WCAG 2.2.2 (contenu essentiel).
14. Pas de maquettes : les dix contrôles anti-clichés sont cochés sur les captures d'écran des écrans livrés.
