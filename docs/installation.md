# Installer MailPilot

MailPilot s’installe à partir d’un seul fichier et d’images publiées. Il n’y a ni
dépôt à cloner, ni secret à préparer.

## Prérequis

- Docker avec Compose 2.24 ou plus récent ;
- 2 Go de mémoire libres (environ 1,1 Go utilisés au repos, mesuré sur une machine) ;
- pour le moteur d’IA local : une carte graphique ; il n’a été mesuré que sur une
  carte de 12 Go ;
- les ports 3000 (application), 9000 (téléchargement des documents) et 8025 (boîte des
  exemples) libres. Seul le port 3000 est ouvert au réseau ; les deux autres n’écoutent
  que sur la machine elle-même.

## Installation

1. Télécharger `docker-compose.yml` depuis la dernière publication du dépôt, dans un
   dossier vide.
2. Démarrer :

   ```bash
   docker compose up -d
   ```

3. Ouvrir <http://localhost:3000>. À la première ouverture, MailPilot demande de créer
   le compte administrateur : nom, adresse e-mail, mot de passe. Vous êtes connecté
   aussitôt.
4. Suivre la carte **Mise en route** du tableau de bord. Elle mène à chaque réglage,
   sans terminal :
   - **Choisir le moteur d’IA** : un service hébergé avec sa clé, ou un modèle local.
     Tant qu’aucun moteur n’est choisi, un bandeau le rappelle et les e-mails reçus ne
     sont pas traités : chaque dossier s’arrête avec un incident, sans rien envoyer au
     correspondant.
   - **Charger les exemples** (facultatif) : voir la section suivante.
   - **Connecter votre boîte e-mail**.

Le terminal ne sert donc qu’à la commande de démarrage.

### Qui peut créer le premier compte

Tant qu’aucun compte n’existe, la première personne qui ouvre l’application depuis la
machine ou son réseau local le crée ; ensuite cet écran se ferme définitivement.

L’écran doit être ouvert à l’adresse déclarée de l’installation : `FRONTEND_ORIGIN`,
`http://localhost:3000` par défaut. À une autre adresse (`http://127.0.0.1:3000`, un
autre port, l’adresse de la machine sur le réseau, par exemple
`http://192.168.1.5:3000`), le compte n’est pas créé : l’écran le dit, donne l’adresse à
ouvrir sur la machine elle-même et la ligne `FRONTEND_ORIGIN=…` à mettre dans `.env` pour
ouvrir MailPilot à l’adresse de la page. `FRONTEND_ORIGIN` porte une seule adresse :
c’est aussi celle des liens envoyés par e-mail et du retour des connexions Google et
Microsoft.

Depuis un autre réseau, l’écran refuse et explique quoi faire : un serveur joignable
par d’autres avant vous n’est pas à prendre. Il en va de même dès que `FRONTEND_ORIGIN`
est une adresse publique (HTTPS avec un nom de domaine). Choisissez alors l’une de ces
deux voies dans `.env` :

- `SETUP_TOKEN=un-code` : l’écran de création demande ce code ;
- `INITIAL_ADMIN_EMAIL` et `INITIAL_ADMIN_PASSWORD` : le compte est créé au démarrage,
  sans écran (installation automatisée).

Une installation faite avant la version 0.8 garde son compte et son mot de passe
généré : rien ne change pour elle.

Limite : MailPilot reconnaît le réseau local à l’adresse du visiteur. Docker Desktop
(Windows, macOS) et Docker sans privilèges masquent cette adresse : tout visiteur y
paraît local. Sur un tel poste ouvert à Internet, définissez `SETUP_TOKEN`. Derrière un
proxy ou un tunnel que vous placez vous-même devant le port 3000, l’écran reste fermé
sans code : MailPilot ne voit plus que l’adresse du proxy.

### Mot de passe perdu

MailPilot n’envoie pas d’e-mail « mot de passe oublié ». Un administrateur redonne un
mot de passe à un collègue depuis **Utilisateurs**. Si c’est le seul administrateur qui
a perdu le sien, la commande suivante, lancée sur le serveur, lui en génère un nouveau
et ferme ses sessions :

```bash
docker compose exec backend python -m app.reset_password SON_ADRESSE
```

## Charger la démonstration

Une installation neuve est vide. Six e-mails fournisseurs d’exemple sont livrés
dans l’image. Un administrateur les charge depuis le tableau de bord : carte **Mise en
route**, bouton **Charger les exemples**. Tant qu’aucun moteur d’IA n’est choisi, le
bouton s’appelle **Voir les exemples sans IA** : des règles fixes, écrites pour ces six
e-mails, remplacent alors le modèle. Elles ne s’appliquent qu’à la boîte de
démonstration, que l’application crée et marque elle-même : son nom est réservé, et une
vraie boîte, même homonyme, n’est jamais lue par ces règles. La carte suit le chargement, qui
prend quelques minutes avec un modèle, quelques secondes sans.

La même chose existe en ligne de commande, pour une installation automatisée :

```bash
docker compose exec backend python -m app.demo --email VOTRE_ADRESSE --password VOTRE_MOT_DE_PASSE
```

Le chargement crée une boîte de démonstration,
indexe une procédure, publie trois modèles de documents et importe les e-mails. Ils
passent par le même pipeline que du courrier réel et donnent cinq dossiers : complet,
RIB manquant puis reçu, titulaire incohérent, document illisible, tentative
d’injection.

Les réponses que MailPilot envoie arrivent dans une boîte locale, visible sur
<http://localhost:8025>. Rien ne part vers l’extérieur.

- Pour interdire tout appel à un modèle, y compris après le choix d’un moteur à
  l’écran, créer à côté de `docker-compose.yml` un fichier `.env` contenant
  `EXTRACTION_PROVIDER=deterministic`, puis relancer `docker compose up -d`. Les règles
  fixes s’appliquent alors à tout, vrais courriers compris, qu’elles ne savent pas lire.
- La ligne de commande crée aussi un compte relecteur et un compte opérateur, avec le
  mot de passe donné ; le bouton ne crée aucun compte.
- Recharger ne duplique pas les dossiers ; en ligne de commande, `--run-id <nom>` en
  crée un nouveau jeu.
- **Retirer les exemples** : le bouton du même nom, dans la **Mise en route** ou sur la
  ligne de la boîte de démonstration (page **Boîtes e-mail**), supprime les dossiers
  d’exemple, leurs e-mails et pièces jointes, la boîte de démonstration, la procédure et
  les modèles de documents livrés avec eux. Vos dossiers, vos boîtes et vos documents ne
  sont pas touchés ; une procédure ou un modèle d’exemple que vous avez modifié, ou dont
  un vrai dossier se sert, est conservé. Le journal d’activité garde ses lignes et note le
  retrait. Les comptes relecteur et opérateur créés en ligne de commande restent : ils se
  retirent page **Utilisateurs**.
  Tout ce qui est arrivé dans la boîte de démonstration part avec elle, y compris un
  message qu’un administrateur y aurait importé à la main. Si un exemple est encore en
  cours de traitement, le retrait est refusé sans rien supprimer : réessayez une minute
  plus tard.
- **Ne plus lancer la boîte de réception des exemples** : une fois les exemples retirés,
  ajoutez `MAIL_CATCHER=0` (seule valeur admise) au fichier `.env` placé à côté de
  `docker-compose.yml`, puis
  relancez `docker compose up -d`. Le service `mailpit` est arrêté et supprimé, le port
  8025 n’est plus ouvert, et l’installation tourne avec huit services. MailPilot le
  constate seul : la mise en route ne propose plus de charger les exemples, et la ligne de
  commande répond que les exemples ne sont pas disponibles. Retirer la ligne et relancer
  la même commande remet tout en place. Ne le faites pas tant que des exemples sont
  chargés : les réponses qu’ils envoient n’auraient plus de destinataire.

## Ce qui se passe au premier démarrage

Le service `init` génère quatre secrets dans le volume `secrets`, un fichier par
secret : clé de signature des sessions, clé de chiffrement des identifiants de
boîtes e-mail, mots de passe de PostgreSQL et du stockage. Il ne remplace jamais un
fichier existant. Aucun mot de passe de compte n’est généré : le premier compte se crée
à l’écran.

PostgreSQL et MinIO lisent leur mot de passe dans ce volume. Les services MailPilot
le montent en lecture seule et en tirent leurs variables d’environnement au
lancement. Une variable définie dans `.env` l’emporte toujours sur le fichier : on
peut donc fournir ses propres secrets.

L’API refuse de démarrer en mode production avec une valeur de développement
(`SECRET_KEY`, `FERNET_KEY`, mot de passe initial ou du stockage).

**Le volume `secrets` fait partie des données.** Sans la clé de chiffrement, les
identifiants des boîtes e-mail enregistrés en base sont illisibles.

## Réglages

Tous les réglages sont optionnels. Télécharger `env.example` depuis la publication, le copier sous le nom `.env` à côté de
`docker-compose.yml`, modifier, puis relancer `docker compose up -d`.

| Besoin | Réglage |
|---|---|
| Moteur d’IA | dans l’application : Paramètres > Moteur d’IA |
| Interdire tout appel à un modèle | `EXTRACTION_PROVIDER=deterministic` |
| Modèle local | profil `local-ai` |
| HTTPS | profil `https`, `MAILPILOT_DOMAIN` |
| Antivirus des pièces jointes | `CLAMAV_ENABLED=true`, profil `security` |
| Autres ports | `MAILPILOT_PORT`, `STORAGE_PORT` ; `FRONTEND_ORIGIN` doit suivre le port de l’application (ce n’est pas automatique), par exemple `http://localhost:3310` |
| Version précise | `MAILPILOT_VERSION` |
| Site sans accès à Internet | `UPDATE_CHECK_ENABLED=false` |
| Mise à jour depuis l’application | profil `self-update` |
| Limite de connexion par visiteur derrière HTTPS | `TRUST_FORWARDED_FOR=true`, avec le profil `https` seulement |
| Connecteur vers un réseau privé | `CONNECTOR_ALLOW_PRIVATE_NETWORKS=true` |
| Pertinence minimale d’une procédure citée | dans l’application : Paramètres > Règles opérationnelles |

## Moteur d’IA

Un administrateur le choisit dans **Paramètres > Moteur d’IA** : OpenAI, Mistral,
OpenRouter, tout service qui parle le format OpenAI (adresse libre), ou un modèle local.
La liste des modèles est lue chez le fournisseur au moment du choix, et le bouton
« Tester » envoie une courte requête avant d’enregistrer. La clé est chiffrée en base et
n’est jamais renvoyée au navigateur.

Sans choix dans l’application, le réglage de l’installation s’applique
(`EXTRACTION_PROVIDER`, `MISTRAL_API_KEY`). Sans aucun moteur, l’extraction retombe sur
des règles : l’application fonctionne, mais sans IA.

Modèle local, aucune donnée ne sort de la machine :

```bash
docker compose --profile local-ai up -d
docker compose exec ollama ollama pull bge-m3
```

Le modèle de langage se télécharge ensuite depuis l’écran Moteur d’IA, qui en propose
plusieurs tailles. `bge-m3` sert à la recherche dans les procédures ; il est requis dès
que le moteur est local. Seul `qwen2.5:7b` a été mesuré par les évaluations du projet.

Changer de moteur relance l’indexation des procédures, car les vecteurs de deux modèles
ne sont pas comparables. Avec OpenRouter ou une adresse libre, la recherche dans les
procédures se fait sur les mots, sans vecteurs.

## Connecter une boîte e-mail

Dans **Boîtes e-mail > Connecter une boîte**, saisir l’adresse suffit : MailPilot
reconnaît le service (y compris pour une adresse d’entreprise, d’après les serveurs de
messagerie du domaine), remplit les réglages et teste la connexion à l’enregistrement.

| Service | Ce qu’il faut |
|---|---|
| Gmail, Google Workspace | validation en deux étapes, puis un mot de passe d’application (lien direct dans l’assistant) |
| OVHcloud, Infomaniak, IONOS, Gandi, Orange, Free, La Poste | le mot de passe de la boîte |
| Zoho, Yahoo, iCloud | un mot de passe d’application |
| Outlook.com, Microsoft 365 | la connexion Microsoft ci-dessous : Microsoft refuse le plus souvent le mot de passe |
| Autre | l’adresse des serveurs IMAP et SMTP, fournie par l’hébergeur |

Seuls Gmail et le serveur local de démonstration ont été vérifiés de bout en bout ; les
autres préréglages reprennent les réglages publiés par chaque service.

### Connexion Google et Microsoft (facultatif)

La connexion « sans mot de passe » demande une préparation unique, par un
administrateur Microsoft 365 ou Google Workspace : chaque installation enregistre sa
propre application chez le fournisseur, MailPilot ne peut pas en embarquer une. Comptez
une dizaine de minutes.

Tout se fait dans **Paramètres > Connexion Google et Microsoft** :

1. cliquer sur « Préparer » : l’écran donne les étapes à suivre chez le fournisseur et
   les valeurs à y copier (adresse de retour, autorisations) ;
2. coller l’identifiant de l’application et son secret (plus l’ID de l’annuaire pour
   Microsoft), puis « Vérifier » et « Enregistrer ».

Aucun fichier à modifier, aucun redémarrage. Le secret est chiffré et n’est plus jamais
affiché. Le bouton « Se connecter » apparaît alors dans **Boîtes e-mail**.

L’adresse de retour découle de `FRONTEND_ORIGIN` : réglez-le d’abord sur l’adresse à
laquelle les utilisateurs ouvrent MailPilot (voir HTTPS ci-dessous). Les variables
`GOOGLE_OAUTH_*` et `MICROSOFT_OAUTH_*` restent acceptées et servent de repli.

Le secret Microsoft expire (24 mois au plus) : ce jour-là, les boîtes Microsoft cessent
d’être relevées. Notez sa date de fin à côté du secret : MailPilot ouvre un incident
30 jours avant, urgent à 7 jours, et le referme une fois le nouveau secret collé.
MailPilot ne peut pas lire cette date chez Microsoft ; sans elle, aucune alerte.

Limite : la préparation proposée vise les comptes de l’entreprise, pas les adresses
personnelles @outlook.com.

### Cadence d’analyse

Avec un moteur d’IA hébergé, MailPilot démarre au plus 5 analyses de dossier par
minute et par organisation (Paramètres, « Dossiers analysés par minute », 0 = sans
limite). Une rafale d’e-mails attend son tour au lieu de faire refuser une partie des
appels par le fournisseur. Si le moteur répond malgré tout qu’il est saturé, le
dossier est remis à 1, 5 puis 15 minutes avant d’être signalé en incident. Les règles
sans IA et un modèle local ne sont pas cadencés. Vérifiez le quota de votre offre :
un dossier consomme plusieurs appels.

## HTTPS

Le mode production réserve les cookies de session à HTTPS. Les navigateurs font une
exception pour `localhost`, pas pour une adresse du réseau local : hors du poste
d’installation, HTTPS est nécessaire.

Avec un nom de domaine qui pointe vers la machine et les ports 80 et 443 joignables
depuis Internet, renseigner dans `.env` :

```bash
MAILPILOT_DOMAIN=mailpilot.exemple.fr
FRONTEND_ORIGIN=https://mailpilot.exemple.fr
S3_PUBLIC_ENDPOINT=https://mailpilot.exemple.fr:9443
MAILPILOT_BIND=127.0.0.1
TRUST_FORWARDED_FOR=true
```

puis lancer :

```bash
docker compose --profile https up -d
```

Caddy obtient et renouvelle le certificat Let’s Encrypt. L’application répond sur
`https://mailpilot.exemple.fr`, les téléchargements de documents sur le port 9443, à
ouvrir aussi. `MAILPILOT_BIND=127.0.0.1` ferme l’accès direct en HTTP au port 3000 (le
port 9000 n’écoute déjà que sur la machine). `TRUST_FORWARDED_FOR=true` fait compter les tentatives de connexion par visiteur,
d’après l’adresse qu’annonce Caddy ; ne l’activez jamais sans ce profil et sans
`MAILPILOT_BIND=127.0.0.1`, sinon cette adresse se falsifie. Les adresses de retour OAuth (`*_OAUTH_REDIRECT_URI`) doivent suivre le nouveau
domaine.

Sans `MAILPILOT_DOMAIN`, le profil sert `https://localhost` avec un certificat
auto-signé, utile pour un essai seulement. Sur un réseau interne sans accès Internet,
Let’s Encrypt ne peut pas valider le domaine : il faut alors un certificat de
l’entreprise, ce que ce profil ne gère pas.

Essai en HTTP sur un réseau de confiance : `MAILPILOT_ENVIRONMENT=evaluation`. Ce mode
désactive aussi le refus des valeurs de développement.

## Accès par API

**Paramètres > Clés d’API** crée une clé en lecture seule ou en lecture et écriture,
avec une date d’expiration. Elle n’est affichée qu’une fois ; seule son empreinte est
conservée.

```bash
curl -H "Authorization: Bearer mp_..." https://mailpilot.exemple.fr/api/v1/cases
curl -H "Authorization: Bearer mp_..." "https://mailpilot.exemple.fr/api/v1/integrations/export?format=json"
```

Une clé ne voit que son organisation, n’a jamais les droits d’administration et se
révoque depuis le même écran. La description complète de l’API est servie par le
backend sur `/docs`.

## Connecteurs sortants

**Administration > Connecteurs** envoie chaque dossier vers une adresse HTTP dès qu’il
devient complet, incomplet, approuvé, rejeté, ou qu’il part en revue humaine. L’écran
crée, active, teste un connecteur et montre l’historique de ses envois. Un envoi en
échec est retenté trois fois.

Avec un secret, chaque envoi porte deux en-têtes :

- `x-mailpilot-timestamp` : l’heure d’envoi, en secondes Unix ;
- `x-mailpilot-signature` : `sha256=` suivi du HMAC-SHA256 de `horodatage.corps`.

Le destinataire recalcule la signature et refuse tout envoi dont l’horodatage a plus de
cinq minutes : un envoi intercepté ne peut alors pas être rejoué. Depuis la version
0.2.1 la signature couvre l’horodatage ; un récepteur écrit pour la 0.2.0, qui signait
le corps seul, doit être adapté.

Adresses acceptées : les services internes de MailPilot, la machine elle-même et la
plage des métadonnées cloud (169.254.0.0/16) sont toujours refusés. Les réseaux privés
(10.x, 172.16-31.x, 192.168.x) le sont par défaut ; pour joindre un ERP interne,
l’exploitant ajoute `CONNECTOR_ALLOW_PRIVATE_NETWORKS=true` dans `.env`. Le contrôle
est refait avant chaque envoi.

## Mise à jour

Les administrateurs sont prévenus de trois façons dès qu’une version plus récente est
publiée : un bandeau en haut de chaque page, un e-mail envoyé une seule fois par version
depuis une boîte de l’organisation, et la carte « Version » de **Paramètres**. Sans
boîte e-mail configurée, seuls le bandeau et la carte apparaissent. Les notes de version
précisent si le fichier `docker-compose.yml` doit lui aussi être retéléchargé.

À la main, sur le serveur :

```bash
docker compose --profile tools run --rm backup
docker compose pull
docker compose up -d
```

La première commande écrit une sauvegarde complète dans `./backups`. Les migrations
s’appliquent au démarrage de l’API. Si `MAILPILOT_VERSION` est fixé dans `.env`, changer
sa valeur avant `pull`. Pour revenir à la version d’avant, voir
[Revenir à la version précédente](#revenir-à-la-version-précédente).

Depuis l’application, par un administrateur :

```bash
docker compose --profile self-update up -d
```

Ce profil ajoute un conteneur `updater`. Quand un administrateur clique sur « Mettre à
jour », il écrit une sauvegarde complète dans `./backups`, télécharge les images et redémarre
l’application (environ une minute d’interruption). Une clé d’API ne peut pas déclencher
la mise à jour, et la demande est tracée dans l’audit.

À savoir avant d’activer ce profil : `updater` détient l’accès à Docker, qui équivaut
aux droits root sur le serveur. Il est isolé de l’application, qui ne peut que déposer
une demande, jamais choisir la commande ni l’image. Le risque qui reste est celui de
toute mise à jour automatique : quiconque peut publier sous le nom de l’image fait
exécuter son code. Le bouton n’apparaît pas si `MAILPILOT_VERSION` est fixé.

### Revenir à la version précédente

Une mise à jour peut changer le schéma de la base : l’ancienne version ne sait pas lire
la nouvelle. Le retour se fait donc par une sauvegarde écrite **avant** la mise à jour,
restaurée avec le fichier `docker-compose.yml` de l’ancienne version.

```bash
# 1. gardez de quoi revenir à la nouvelle version, si elle a servi
docker compose --profile tools run --rm backup
# 2. arrêtez tout — sans « -v », qui supprimerait les données
docker compose --profile tools --profile self-update down
# 3. remettez le docker-compose.yml de l’ancienne version, et dans .env :
#      MAILPILOT_VERSION=0.11.0        (la version à retrouver)
# 4. restaurez la sauvegarde d’avant la mise à jour
docker compose --profile tools run --rm restore mailpilot-AAAAMMJJ-HHMMSS.tar
docker compose up -d --remove-orphans
```

- **Quelle archive** : celle dont la date précède la mise à jour — écrite par la
  commande `backup` avant `pull`, ou par le bouton « Mettre à jour » juste avant de
  changer les images. Jamais une archive écrite par la nouvelle version, sauvegardes
  planifiées `auto-mailpilot-…` comprises : une archive ne dit pas à quelle version du
  schéma elle appartient, et l’ancienne version, restaurée sur un schéma plus récent,
  redémarrerait en boucle (« Can't locate revision » dans `docker compose logs backend`).
  Restaurer alors la bonne archive répare.
- `MAILPILOT_VERSION` doit être fixé **avant** `restore` et le rester tant que vous
  gardez l’ancienne version : sans lui, c’est la plus récente qui reviendrait. Le bouton
  « Mettre à jour » n’apparaît pas tant qu’il est fixé.
- **Tout ce qui a été fait depuis la sauvegarde est perdu** : dossiers reçus, décisions,
  réglages.
- L’ancien fichier Compose se retrouve dans la version publiée correspondante (page des
  versions du dépôt), ou dans votre propre copie d’avant la mise à jour.
- Avec d’autres profils (`https`, `local-ai`, `security`), ajoutez-les aux commandes
  `down` et `up` comme vous le faites d’habitude.

La CI joue ce retour à chaque modification (job `return`) : la version publiée
précédente est installée avec des données et sauvegardée ; elle est mise à jour vers le
commit testé, auquel une migration de plus est ajoutée pour l’essai, puis utilisée ; elle
est ramenée en arrière par les commandes 2 à 4. L’image en service, l’empreinte (lignes,
documents relus, secrets ouverts), les objets stockés, la révision de migration et la
version servie doivent être ceux d’avant.

Ce qui n’est pas joué : un retour de plusieurs versions ; l’archive écrite par le bouton
« Mettre à jour » (même format, autre script) ; la sauvegarde de l’étape 1 ; les autres
profils.

## Sauvegarde et restauration

### Sauvegarder

```bash
docker compose --profile tools run --rm backup
```

Le script lancé vient de l’image de l’application : au démarrage, le service `init` le
dépose dans le volume `tools`, que `backup`, `restore` et `updater` lisent sans pouvoir y
écrire. Ce fichier Compose demande donc des images 0.10 ou plus : avec une
`MAILPILOT_VERSION` antérieure épinglée, le volume reste vide et la commande s’arrête
sur « No such file ». Le fichier Compose d’une 0.9, qui porte ses propres scripts,
continue de fonctionner tel quel.

Une commande, une archive : `./backups/mailpilot-AAAAMMJJ-HHMMSS.tar`. Elle contient
tout ce qu’il faut pour retrouver l’installation, ici ou sur un autre serveur :

| Entrée | Contenu |
|---|---|
| `database.dump` | la base : dossiers, réglages, comptes, journal |
| `documents.tar.gz` | les pièces jointes et les documents produits (volume `minio-data`) |
| `secrets.tar.gz` | les clés de l’installation (volume `secrets`) |
| `env` | votre fichier `.env`, s’il existe |
| `MANIFEST.sha256` | l’empreinte de chaque entrée, contrôlée à la restauration |

L’application peut rester en marche. La base est prise en premier : un document arrivé
pendant la copie est en trop dans l’archive, jamais manquant.

**L’archive contient les secrets.** Qui la lit peut déchiffrer les mots de passe des
boîtes e-mail et la clé du moteur d’IA : elle se garde comme le serveur lui-même, hors
de lui. Sans ses secrets, à l’inverse, une base restaurée ne peut plus ouvrir ce qu’elle
a chiffré ; c’est pourquoi ils voyagent ensemble.

Ne sont pas sauvegardés, parce qu’ils se reconstituent : les modèles d’un moteur local
(retéléchargés), les certificats HTTPS (réémis), la file des tâches en cours.

`BACKUP_DIR` dans `.env` change ce dossier.

### Sauvegarde planifiée

Sans rien régler, une sauvegarde complète est écrite chaque jour dans `./backups`, sous
le nom `auto-mailpilot-AAAAMMJJ-HHMMSS.tar`. La première est prise à la prochaine heure
réglée, pas au démarrage : une installation neuve ou tout juste restaurée ne se sauvegarde
pas vide. Chaque archive est relue contre son manifeste avant d’être gardée ; les plus
anciennes sont alors retirées.

| Réglage (`.env`) | Défaut | Effet |
|---|---|---|
| `BACKUP_AT` | `03:00` | Heure de la sauvegarde ; `off` l’arrête |
| `BACKUP_KEEP` | `7` | Nombre d’archives planifiées gardées |
| `TZ` | `UTC` | Fuseau dans lequel l’heure est lue, par exemple `Europe/Paris` |

- Seules les archives planifiées sont retirées. Celles faites à la main ou avant une mise
  à jour (`mailpilot-….tar`) restent : leur ménage vous revient.
- Une sauvegarde qui échoue ne retire rien : la dernière archive valide est toujours là.
  Elle est tentée à nouveau toutes les heures jusqu’à réussir.
- Un réglage illisible (`BACKUP_AT=25:00`, `BACKUP_KEEP=0`) n’arrête pas les sauvegardes
  et ne vide pas le dossier : la valeur par défaut est appliquée, et le service le dit
  dans son journal.
- Ce fichier Compose demande des images 0.12 ou plus : avec une version antérieure
  épinglée, le service ne trouve pas son script et redémarre sans fin.
- Une sauvegarde tout de suite, sans attendre l’heure :
  `docker compose run --rm backup-schedule --once`.
- Le service `backup-schedule` n’a pas accès à Docker. Il lit les volumes en lecture
  seule et n’écrit que dans `./backups` et dans son volume d’état.
- Dans MailPilot, **Paramètres → Sauvegardes** montre la dernière archive et l’état du
  service. Un échec ou un service arrêté est aussi écrit par e-mail aux administrateurs,
  une fois par jour tant qu’il dure. Le détail complet se lit sur le serveur :
  `docker compose logs backup-schedule`.
- **Ces archives restent sur le serveur.** Une sauvegarde qui disparaît avec la machine
  n’en est pas une : copiez `./backups` ailleurs, par le moyen de votre choix.

### Restaurer

Sur le même serveur pour revenir en arrière, ou sur un serveur neuf où seuls
`docker-compose.yml` et l’archive (dans `./backups`) ont été copiés :

```bash
docker compose stop
docker compose --profile tools run --rm restore mailpilot-AAAAMMJJ-HHMMSS.tar
docker compose up -d
```

La restauration remplace la base, les documents et les secrets par ceux de l’archive.
Elle refuse de démarrer si l’application tourne, et contrôle l’archive avant de toucher
à quoi que ce soit : une archive abîmée laisse l’installation intacte.

Rien n’est remplacé avant que tout soit lisible : la base est relue sous un autre nom,
les documents et les secrets dans un dossier d’attente. Le remplacement ne commence
qu’ensuite. S’il échoue en route, chaque partie est remise à sa place : vous retrouvez
l’installation d’avant, pas un mélange des deux. S’il est coupé net (arrêt du serveur,
conteneur tué), relancez la commande : elle commence par cette remise en place. La CI
vérifie les deux cas, en interrompant la restauration à chaque étape.

Limite : pendant le remplacement, l’état d’avant n’existe qu’en un exemplaire, dans le
dossier `.mailpilot-restore` de chaque volume. Après une restauration coupée, ne
relancez pas MailPilot avant d’avoir relancé la restauration.

Sur un serveur neuf, reprenez aussi votre `.env` : il est dans l’archive
(`tar -xf backups/mailpilot-….tar env`).

Un fichier `.dump` (la sauvegarde de la base seule que faisait la mise à jour depuis
l’application jusqu’à la version 0.8) se restaure par la même commande ; documents et
secrets ne sont alors pas touchés. Depuis, cette mise à jour écrit la même archive
complète que la commande de sauvegarde.

### Vérifier

```bash
docker compose exec backend python -m app.fingerprint
```

Cette commande compte les lignes, relit chaque document et le compare à l’empreinte
prise à sa réception, et vérifie que chaque secret chiffré s’ouvre encore. Lancée avant
la sauvegarde et après la restauration, elle doit afficher la même chose ; elle sort en
erreur si un document manque ou si un secret ne s’ouvre plus. Elle n’affiche ni contenu
ni secret.

Ce parcours est rejoué à chaque modification du code : la CI installe MailPilot, charge
les exemples, sauvegarde, supprime tous les volumes, restaure, et compare les deux
empreintes.

## Désinstallation

```bash
docker compose down        # arrête, conserve les données
docker compose down -v     # supprime aussi les données et les secrets
```

## Limites

- **Boîtes Microsoft** : sans la connexion Microsoft ci-dessus, une boîte Outlook.com ou
  Microsoft 365 ne se connecte généralement pas.

- **Connexion** : quatre erreurs de mot de passe ne coûtent rien ; la cinquième impose
  cinq secondes d’attente, chacune des suivantes le double, jusqu’à dix minutes. Un bon
  mot de passe remet le compteur à zéro. Le compteur est tenu par compte et par
  visiteur : les erreurs d’un tiers ne ferment pas le compte à son titulaire. Deux
  réserves : là où l’adresse du visiteur est masquée (Docker Desktop), tous partagent
  le même compteur ; et trente erreurs sur un compte en dix minutes, venues d’adresses
  différentes, ralentissent ce compte pour tout le monde.

- **Travaux d’arrière-plan** : si le worker s’arrête en plein travail, le traitement
  d’un dossier, la relève d’une boîte, le chargement des exemples et l’indexation d’une
  procédure sont repris, au plus tard une heure après (`TASK_REDELIVERY_SECONDS`). Le
  traitement reprend à l’étape interrompue, sans refaire les précédentes. Sa réponse au
  correspondant part **une fois au plus** : elle est enregistrée avant de partir, et un
  worker tué pendant l’envoi ne la renvoie pas — le dossier indique alors « Envoi
  interrompu », le message étant peut-être parti. Une étape qui fait tomber le worker
  trois fois de suite met le dossier en échec au lieu de tourner sans fin. Les autres
  envois (demande manuelle, avertissement, confirmation du portail) ne sont pas rejoués.
  Aucune tâche ne dure plus de trente minutes (`TASK_TIME_LIMIT_SECONDS`), sauf le
  téléchargement d’un modèle local. Un `TASK_REDELIVERY_SECONDS` réglé plus court que
  cette durée est relevé juste au-dessus, et le worker le dit à son démarrage : sinon
  un traitement encore en cours serait lancé une seconde fois.

- une seule machine : pas de haute disponibilité ni de répartition de charge ;
- HTTPS intégré pour un domaine public seulement, pas pour un certificat d’entreprise ;
- le stockage des documents a son propre port pour les liens de téléchargement signés :
  9000 sur la machine seulement, 9443 en HTTPS. `STORAGE_BIND=0.0.0.0` ouvre le premier
  au réseau, `MAIL_CATCHER_BIND=0.0.0.0` la boîte des exemples, qui n’a pas de mot de passe ;
- la sauvegarde se lance à la main : ni planification, ni rotation, ni copie hors du serveur ;
- la mise à jour depuis l’application demande le profil `self-update` et son accès à Docker ;
- le seuil de pertinence des procédures est à régler par organisation : aucune valeur n’a été mesurée ;
- OpenRouter : seule la liste des modèles a été vérifiée, pas un traitement complet ;
- la démonstration ne couvre que le parcours fournisseur.
