---
title: Gérer les prompts
sidebar_position: 1
---

# Gérer les prompts

La page principale de PromptVault affiche la liste de vos prompts et skills à côté d’un volet de lecture : parcourez les titres à gauche, sélectionnez-en un et lisez-le en entier à droite, sans ouvrir de boîte de dialogue.

## S'orienter dans PromptVault {#finding-your-way-around}

Chaque page de l'application, une fois connecté, affiche la même barre supérieure : la navigation est toujours au même endroit.

- **Vues.** **Bibliothèque**, **Favoris**, **Partagés avec moi** et **Skills** se suivent dans la barre. Chaque vue a sa propre adresse (`/favorites`, `/shared` et `/skills` ; la bibliothèque est la page d'accueil), ce qui permet de l'enregistrer comme signet, de l'ouvrir dans un nouvel onglet ou de recharger la page sans perdre sa place. La bibliothèque liste ensemble les prompts et les skills ; les trois autres vues en montrent une partie.
- **Nouveau.** Le bouton bleu ouvre un menu pour créer un prompt ou importer un [skill](./skills.md).
- **Paramètres.** Ce menu contient **Organiser** ([**Catégories**](./categories.md) et [**Étiquettes**](./tags.md)), [**Importer/Exporter**](./import-export.md), [**Sauvegardes**](./backups.md), **Profil**, **Administration** (administrateurs uniquement) et **Documentation**.
- **Compte.** Ce menu contient le choix de la langue, **Profil** et **Se déconnecter**. Lorsque l'authentification est désactivée, **Partagés avec moi**, **Profil** et **Se déconnecter** n'apparaissent pas et le menu ne propose plus que la langue.
- **Petits écrans.** Le bouton **Menu** ouvre un tiroir avec les mêmes éléments. Les commandes de recherche et de filtrage passent dans un panneau **Filtres** en haut de la liste. Entre 1024 et 1279 pixels de large, elles se placent dans une barre d’outils au-dessus de la liste.

## Lire un prompt {#reading-a-prompt}

Chaque ligne affiche le titre, une étoile si l’élément est un favori, la date de dernière modification, la catégorie et jusqu’à trois tags. Sélectionnez une ligne pour ouvrir le prompt dans le volet de lecture, avec son texte complet, sa catégorie, ses tags, sa version, sa dernière modification et son propriétaire.

- **Copier** copie le prompt. S’il contient des [espaces réservés](./placeholders.md), remplissez-les d’abord au-dessus du texte.
- **Brut** et **Mis en forme**, au-dessus du texte, basculent entre le texte tel qu’il est écrit et sa mise en forme Markdown : titres, listes, blocs de code et tableaux. Le mode brut est celui par défaut, et le navigateur retient votre choix. Les espaces réservés restent surlignés dans les deux modes, et **Copier** copie toujours le texte brut.
- Le menu **…** regroupe **Modifier**, la copie avec étiquette de version, **Historique**, **Partager** et **Mettre à la corbeille**. Seules les actions permises par votre accès apparaissent.
- La case à cocher d’une ligne la sélectionne pour les actions groupées. Elle ne change pas le contenu du volet.

Les skills figurent dans la même liste avec la mention **Skill**. Sélectionner un [skill](./skills.md) l’ouvre dans le volet de lecture, comme un prompt, avec **Copier SKILL.md** comme action principale.

## Créer un lien vers un prompt {#linking-to-a-prompt}

Chaque prompt a sa propre adresse, par exemple `/prompts/42`. Enregistrez-la comme signet, rechargez-la ou envoyez-la à une personne qui y a accès ; les boutons **Précédent** et **Suivant** du navigateur parcourent les prompts ouverts. Un prompt ouvert depuis **Favoris** ou **Partagés avec moi** conserve cette vue dans son adresse. Les skills ont aussi une adresse, par exemple `/skills/12` dans la vue **Skills**.

Si vous ouvrez l’adresse d’un prompt supprimé ou auquel vous n’avez pas accès, le volet indique que le prompt n’est pas disponible. Si vous n’êtes pas connecté, on vous demande d’abord de vous connecter, puis vous revenez au prompt.

## Au clavier {#using-the-keyboard}

| Touche | Dans la liste ou le volet de lecture |
| --- | --- |
| **↑** / **↓** | Ligne précédente ou suivante ; le volet suit |
| **Début** / **Fin** | Première ou dernière ligne chargée |
| **Entrée** | Passer dans le volet |
| **Échap** | Revenir du volet à la ligne sélectionnée |
| Lettres | Aller au titre suivant commençant par ces lettres |

## Sur un téléphone {#on-a-phone}

En dessous de 1024 pixels de large, la liste occupe tout l’écran et un prompt s’ouvre en plein écran, avec **Copier** en bas. Le bouton de retour en haut, ou le bouton Précédent du navigateur, ramène à la liste là où vous l’aviez laissée. Balayez une ligne vers la gauche pour la mettre à la corbeille (après confirmation) ou vers la droite pour la modifier.

## Créer un prompt {#creating-a-prompt}

Pour créer un prompt, indiquez un titre et un contenu. La catégorie, les tags et la note de modification sont facultatifs. Le premier enregistrement crée la version #1 dans l’[historique des versions](./versioning.md).

## Modifier un prompt {#editing-a-prompt}

Chaque modification enregistre automatiquement la version numérotée suivante. Utilisez **Qu’avez-vous modifié ? (facultatif)** pour ajouter une note à l’historique.

## Supprimer un prompt {#deleting-a-prompt}

Mettre un prompt ou un skill à la corbeille le masque dans les vues actives et conserve son historique, ses fichiers et ses autorisations de partage. Utilisez **Annuler** après l’action ou ouvrez **Paramètres → Corbeille** pour le restaurer.

La suppression automatique peut intervenir après 30 jours. **Supprimer définitivement** efface immédiatement l’élément, ses versions, ses fichiers et ses autorisations de partage après confirmation. Chaque propriétaire gère ses éléments, les administrateurs les gèrent tous et, lorsque l’authentification est désactivée, tout utilisateur peut gérer la corbeille.

## Mise en favori {#favoriting}

Utilisez l’étoile du volet de lecture pour marquer un prompt comme favori ; les favoris portent une étoile dans la liste. Ouvrez **Favoris** dans la barre supérieure pour n’afficher que les prompts que vous utilisez le plus. Seul le propriétaire du prompt peut basculer son statut de favori — la mise en favori est un marqueur personnel, pas un marqueur partagé. Le propriétaire d’un skill utilise la même étoile dans le volet de lecture.

## Filtrer et parcourir {#filtering-and-browsing}

Dans chaque vue, la liste peut être filtrée par [catégorie](./categories.md), par [tag](./tags.md), ou par requête de [recherche](./search.md), et les résultats sont paginés — voir [Pagination](./pagination.md) pour le fonctionnement du bouton « Charger plus » sur les grandes bibliothèques. Filtrer ne ferme pas le prompt en cours de lecture.
