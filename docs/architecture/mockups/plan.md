# Plan des maquettes ECR-001 et ECR-002

## Première passe

- **Couleurs** (jetons ASIN, aucune nouvelle teinte hors états) : fond `background`, surfaces `card` bordées de `border`, texte `foreground` et `muted-foreground`, action `primary`. Les quatre couleurs d'état (`states.css`) sont les seules couleurs vives et reprennent celles de la vidéo annotée.
- **Typographie** : Public Sans pour tout ce qui se lit ; IBM Plex Mono pour ce que l'on vérifie : chiffres, heures, numéros de véhicule, codes de place et de caméra.
- **Mise en page ECR-001** : en-tête (titre, caméra, période) ; un bloc dominant « Places libres » avec le plan des places ; une ligne de chiffres secondaires ; dessous, deux colonnes inégales : alertes à traiter (tableau, 2/3) et caméras (liste, 1/3).

```
+--------+--------------------------------------------------------------+
| nav    | Tableau de bord                   [Caméra v] [Aujourd'hui v] |
|        | +----------------------------------------------------------+ |
|        | | 23 places libres sur 140                  84 % occupées  | |
|        | | Rang sud  [][][][][][][][][]                              | |
|        | | Rang nord [][][][][][][][][][][][][]                      | |
|        | +----------------------------------------------------------+ |
|        | 31 en circulation | 4 arrêtés | 117 stationnés | 212 entrées |
|        | +-- Alertes à traiter --------------+ +-- Caméras --------+ |
|        | | heure  type   caméra  véhicule    | | statut  nom        | |
|        | +-----------------------------------+ +--------------------+ |
+--------+--------------------------------------------------------------+
```

- **Mise en page ECR-002** : barre d'outils (choix de caméra, grille 1 ou 4, annotations, plein écran) ; à gauche la vidéo au format 16:9 ; à droite un rail : places de la caméra en chiffres, puis le fil des changements d'état.

```
+--------+------------------------------------------+-------------------+
| nav    | Parking simulé  En ligne   [1|4] [Annot] | 6 libres sur 9    |
|        | +--------------------------------------+ | Fil d'événements  |
|        | |                                      | | 10:43:41 Car #004 |
|        | |          flux annoté 16:9            | |   En circulation  |
|        | |                                      | | 10:43:39 Car #003 |
|        | +--------------------------------------+ |   Arrêté          |
|        | Légende : Stationné En circulation ...   |                   |
+--------+------------------------------------------+-------------------+
```

- **Principes** : la donnée d'abord, aucune décoration ; un seul chiffre domine chaque écran ; l'état d'un véhicule est toujours point coloré plus mot ; aucun bouton plein sauf l'action principale (ECR-001 : aucune ; ECR-002 : « Plein écran » reste `outline`, aucune action principale n'étant nécessaire).

## Seconde passe

Revue contre la consigne et `page-patterns.md` :

- La première idée d'ECR-001 alignait quatre cartes égales (libres, en circulation, arrêtés, stationnés) : c'est le générique du patron 4. Remplacé par un indicateur dominant (places libres, la question que se pose un opérateur) et une seule ligne de chiffres secondaires sans icônes.
- Le plan des places remplace un graphique d'occupation en anneau : il dit la même chose et montre en plus **où** sont les places libres, ce qui est propre au sujet.
- Le fil d'ECR-002 était une liste de cartes ; devenu une liste serrée (densité 7) avec l'heure en `font-mono`, alignée sur une colonne.
- Les numéros de véhicule reprennent le format de la vidéo (`#004`) pour que l'opérateur relie le fil et l'image.
- Retiré : un sélecteur de thème dans l'en-tête (il vit en bas de la navigation, section 2 de `ui.md`).
