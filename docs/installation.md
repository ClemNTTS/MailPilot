# Installer MailPilot

MailPilot s’installe à partir d’un seul fichier et d’images publiées. Il n’y a ni
dépôt à cloner, ni secret à préparer.

## Prérequis

- Docker avec Compose 2.24 ou plus récent ;
- 2 Go de mémoire libres (environ 1,1 Go utilisés au repos, mesuré sur une machine) ;
- pour le moteur d’IA local : une carte graphique ; il n’a été mesuré que sur une
  carte de 12 Go ;
- les ports 3000 (application) et 9000 (téléchargement des documents) libres.

## Installation

1. Télécharger `docker-compose.yml` depuis la dernière publication du dépôt, dans un
   dossier vide.
2. Démarrer :

   ```bash
   docker compose up -d
   ```

3. Afficher le compte créé :

   ```bash
   docker compose exec backend python -m app.first_boot credentials
   ```

4. Ouvrir <http://localhost:3000> et changer le mot de passe.

## Charger la démonstration

Une installation neuve est vide. Six e-mails fournisseurs d’exemple sont livrés
dans l’image :

```bash
docker compose --profile demo up -d
docker compose exec backend python -m app.demo
```

La commande se connecte avec le compte initial, crée une boîte de démonstration,
indexe une procédure, publie trois modèles de documents et importe les e-mails. Ils
passent par le même pipeline que du courrier réel et donnent cinq dossiers : complet,
RIB manquant puis reçu, titulaire incohérent, document illisible, tentative
d’injection.

Les réponses que MailPilot envoie arrivent dans une boîte locale, visible sur
<http://localhost:8025>. Rien ne part vers l’extérieur.

- Si le mot de passe du compte initial a été changé, ajouter `--email` et
  `--password`.
- Relancer la commande ne duplique pas les dossiers ; `--run-id <nom>` en crée un
  nouveau jeu.
- Il n’existe pas de commande pour retirer la démonstration : elle se supprime avec
  les données (`docker compose down -v`).

## Ce qui se passe au premier démarrage

Le service `init` génère cinq secrets dans le volume `secrets`, un fichier par
secret : clé de signature des sessions, clé de chiffrement des identifiants de
boîtes e-mail, mots de passe de PostgreSQL et du stockage, mot de passe du premier
compte. Il ne remplace jamais un fichier existant.

PostgreSQL et MinIO lisent leur mot de passe dans ce volume. Les services MailPilot
le montent en lecture seule et en tirent leurs variables d’environnement au
lancement. Une variable définie dans `.env` l’emporte toujours sur le fichier : on
peut donc fournir ses propres secrets.

L’API refuse de démarrer en mode production avec une valeur de développement
(`SECRET_KEY`, `FERNET_KEY`, mot de passe initial ou du stockage).

**Le volume `secrets` fait partie des données.** Sans la clé de chiffrement, les
identifiants des boîtes e-mail enregistrés en base sont illisibles.

## Réglages

Tous les réglages sont optionnels. Copier `.env.example` en `.env` à côté de
`docker-compose.yml`, modifier, puis relancer `docker compose up -d`.

| Besoin | Réglage |
|---|---|
| Extraction par Mistral | `MISTRAL_API_KEY` |
| Extraction locale | `EXTRACTION_PROVIDER=ollama`, profil `local-ai` |
| Antivirus des pièces jointes | `CLAMAV_ENABLED=true`, profil `security` |
| Autres ports | `MAILPILOT_PORT`, `STORAGE_PORT` |
| Accès par un nom de domaine | `FRONTEND_ORIGIN`, `S3_PUBLIC_ENDPOINT` |
| Version précise | `MAILPILOT_VERSION` |

Moteur local :

```bash
docker compose --profile local-ai up -d
docker compose exec ollama ollama pull qwen2.5:7b
```

Sans clé Mistral ni moteur local, l’extraction retombe sur des règles : l’application
fonctionne, mais sans IA.

## Accès depuis un autre poste

Le mode production réserve les cookies de session à HTTPS. Les navigateurs font une
exception pour `localhost`, pas pour une adresse du réseau local.

- Usage réel : placer un proxy HTTPS devant les ports 3000 et 9000, puis renseigner
  `FRONTEND_ORIGIN` et `S3_PUBLIC_ENDPOINT` avec les adresses publiques.
- Essai en HTTP sur un réseau de confiance : `MAILPILOT_ENVIRONMENT=evaluation`. Ce
  mode désactive aussi le refus des valeurs de développement.

MailPilot ne fournit pas le proxy HTTPS.

## Mise à jour

```bash
docker compose pull
docker compose up -d
```

Les migrations de base s’appliquent au démarrage de l’API. Pour rester sur une
version, fixer `MAILPILOT_VERSION` dans `.env`.

## Sauvegarde

Trois volumes portent les données : `postgres-data`, `minio-data` et `secrets`.

```bash
docker compose exec postgres pg_dump -U mailpilot mailpilot > mailpilot.sql
```

Cette commande ne couvre que la base. Les documents et les secrets se sauvegardent
en copiant leurs volumes, services arrêtés.

## Désinstallation

```bash
docker compose down        # arrête, conserve les données
docker compose down -v     # supprime aussi les données et les secrets
```

## Limites

- une seule machine : pas de haute disponibilité ni de répartition de charge ;
- pas de HTTPS intégré ;
- le stockage des documents est exposé sur le port 9000 pour les liens de
  téléchargement signés ;
- la restauration d’une sauvegarde n’est pas outillée ;
- la démonstration ne couvre que le parcours fournisseur.
