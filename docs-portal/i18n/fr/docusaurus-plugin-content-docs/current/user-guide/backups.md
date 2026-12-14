---
title: Sauvegardes
sidebar_position: 2
---

# Sauvegardes

PromptVault inclut des fonctions de sauvegarde et de restauration pour les copies planifiées, la vérification d'intégrité, le chiffrement et le stockage cloud optionnel. Une sauvegarde aide à récupérer des données ; un export ne la remplace pas lorsque vous devez préserver les droits de partage.

Les nouvelles sauvegardes de l’application excluent la corbeille ainsi que ses versions, fichiers et autorisations de partage. Cela vaut pour les sauvegardes manuelles, planifiées et préalables à une opération. Les anciennes archives et les instantanés externes gardent leur contenu d’origine.

Une restauration complète remplace toute la base de données : le contenu de la corbeille à ce moment-là, pour tous les utilisateurs, est supprimé définitivement. La restauration de prompts sélectionnés laisse la corbeille intacte. Les sauvegardes conservent les journaux d’audit de la corbeille, et une restauration complète ramène cet historique à son état au moment de la sauvegarde.

## Sauvegardes planifiées {#scheduled-backups}

Les administrateurs configurent les sauvegardes automatiques depuis la page Sauvegardes (**Paramètres**, puis **Sauvegardes**). Choisissez une fréquence quotidienne, hebdomadaire ou mensuelle, ainsi qu'une heure, puis activez la planification. Si une sauvegarde planifiée doit démarrer alors qu'une autre est déjà en cours, PromptVault ignore la nouvelle exécution et enregistre cette décision.

La première sauvegarde d'une installation (ou la première après qu'une sauvegarde précédente devienne inutilisable) est toujours une sauvegarde complète ; les sauvegardes planifiées suivantes sont incrémentales, ne stockant que ce qui a changé depuis la dernière sauvegarde complète afin de limiter l'espace de stockage utilisé.

## Vérification d'intégrité {#integrity-verification}

Le contenu de chaque sauvegarde est validé après sa création, et le résultat est enregistré. Une somme de contrôle est stockée avec les métadonnées de chaque sauvegarde afin de pouvoir revérifier son intégrité ultérieurement. Vous pouvez aussi déclencher manuellement un test d'intégrité sur une sauvegarde existante à tout moment depuis la page de gestion des sauvegardes — utile avant d'en avoir réellement besoin pour une restauration.

La restauration vérifie elle-même la somme de contrôle. Si le fichier de sauvegarde ne correspond plus à celle-ci, parce qu'il a été modifié ou endommagé, PromptVault refuse la restauration, ne modifie rien et consigne le refus dans le journal d'audit. Une sauvegarde créée avant l'enregistrement des sommes de contrôle se restaure sans cette vérification tant que vous ne l'avez pas vérifiée une fois. Une restauration s'arrête aussi, sans toucher à vos données, si la sauvegarde de sécurité qu'elle effectue d'abord ne peut pas être créée. Cela s'applique aux restaurations complètes et sélectives.

## Chiffrement {#encryption}

Les sauvegardes peuvent être chiffrées avec une clé que vous fournissez avant leur écriture sur le stockage ; PromptVault ne stocke jamais les clés de chiffrement en clair. La rotation des clés est prise en charge — les sauvegardes déjà chiffrées avec une clé précédente restent accessibles pendant la transition vers une nouvelle clé.

## Stockage cloud {#cloud-storage}

Depuis la page Sauvegardes, configurez un fournisseur compatible S3, Google Drive ou Dropbox comme destination. PromptVault conserve une copie locale même lorsque l'envoi vers le cloud est configuré, et vous pouvez restaurer directement depuis le stockage cloud.

Les identifiants du fournisseur cloud (clé d'accès / clé secrète) sont chiffrés au repos à l'aide de `PROMPTVAULT_CLOUD_CREDS_PASSPHRASE` — voir [Configuration](../configuration/index.md#backups). Cette variable est requise avant de pouvoir ajouter un fournisseur cloud.

## Aperçu de restauration et restauration sélective {#restore-preview-and-selective-restore}

Avant d'appliquer une restauration, consultez l'aperçu : il liste les prompts qui seront ajoutés, modifiés ou supprimés. Sélectionnez uniquement les prompts à restaurer, ou restaurez la sauvegarde complète. N'appliquez pas la restauration avant de comprendre les changements listés.

Avec PostgreSQL, la restauration d'une sauvegarde antérieure à la corbeille la met d'abord à niveau dans une base temporaire. Le rôle de base de données doit disposer du privilège `CREATEDB` ; sans lui, la restauration s'arrête et vos données actuelles restent inchangées.

## Rétention {#retention}

Une période de rétention configurable (en jours) détermine quand les sauvegardes plus anciennes deviennent éligibles au nettoyage, afin que l'espace de stockage des sauvegardes ne croisse pas indéfiniment.

## Remarques pratiques {#practical-notes}

- Gardez `PROMPTVAULT_DATA_DIR` distinct par environnement (dev/staging/prod) — partager un répertoire de données entre environnements peut faire entrer en collision les sauvegardes et restaurations planifiées, puisqu'elles sont stockées relativement à ce répertoire.
- Testez occasionnellement une restauration, pas uniquement une sauvegarde. La vérification d'intégrité confirme que le fichier de sauvegarde est lisible ; un aperçu de restauration confirme qu'il contient les données attendues.
