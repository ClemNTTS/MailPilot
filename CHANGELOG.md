# Journal des versions

Les versions antérieures à la 0.9.0 sont décrites sur la page
[Releases](https://github.com/ClemNTTS/MailPilot/releases).

## 0.12.1

Corrections seulement. L'écran de première ouverture dit à quelle adresse ouvrir
MailPilot au lieu de refuser sans rien dire, et le seuil de complétude d'un type de
dossier n'accepte plus un booléen. Deux effets sur l'API, détaillés plus bas : un
champ de plus dans `GET /api/v1/setup`, et un booléen refusé là où il passait.
Aucune migration.

### Premier lancement

- **Corrigé** : ouvert à une autre adresse que celle déclarée (`http://127.0.0.1:3000`
  au lieu de `http://localhost:3000`, un autre port sans `FRONTEND_ORIGIN`), l'écran de
  création du premier compte refusait et se vidait sans rien dire, autant de fois qu'on
  essayait. Il dit maintenant, avant toute saisie, à quelle adresse ouvrir MailPilot, et
  la ligne `FRONTEND_ORIGIN=…` à écrire pour garder l'adresse de la page. La règle ne
  change pas : le compte ne se crée toujours que depuis l'adresse déclarée.
- **API** : `GET /api/v1/setup` renvoie un champ de plus, `open_at`, la liste des
  adresses d'où le premier compte se crée (vide quand toute adresse convient, qu'un
  compte existe, ou pour un visiteur extérieur au réseau de l'installation). La création refusée pour cette raison répond `403` avec le code
  `setup_wrong_address` au lieu de `setup_needs_token`.
- `docs/installation.md` disait que le compte se crée « depuis la machine ou son réseau
  local » sans dire à quelle adresse ; c'est écrit, et `MAILPILOT_PORT` renvoie à
  `FRONTEND_ORIGIN`.

### Types de dossier

- **Corrigé, et l'API refuse ce qu'elle acceptait** : le seuil de complétude d'un type
  de dossier (`minimum_completeness`) acceptait `true` ou `false`, lus comme 1 ou 0
  sur 100. Il n'accepte plus qu'un nombre de 0 à 100, comme le réglage voisin
  `off_topic_threshold` ; un booléen est refusé avec la même phrase qu'une valeur hors
  bornes. Le curseur de l'écran n'envoie que des nombres : seuls le cadre de texte
  codé et un appel direct à l'API pouvaient porter un booléen. Un type déjà
  enregistré avec un booléen continue de fonctionner comme avant, et demandera un
  nombre à sa prochaine modification.

### Intégration continue

- **Corrigé** : le job `return` échouait depuis la publication de la 0.12.0. Il refusait
  tout conteneur `backup-schedule` après le retour, ce qui n'était juste que pour un
  retour vers la 0.11.0, qui n'avait pas ce service. Il refuse maintenant tout service
  que le fichier Compose de la version précédente ne nomme pas.

## 0.12.0

Fiabilité d'abord : sauvegarde planifiée, mise à jour depuis
l'application et retour à la version précédente joués en CI, reprise après la mort
d'un worker avec un vrai broker, contrat d'API comparé à la version publiée. Les
critères d'une 1.0.0 et ce qui prouve chacun sont dans `docs/feuille-de-route.md`.
Ce qui change à l'usage : une carte « Sauvegardes » dans les paramètres, les étapes
d'une mise à jour affichées, et le compte d'envoi de l'application réglé depuis son
adresse, comme une boîte de réception. Aucune migration.

### Feuille de route

- `docs/feuille-de-route.md` : les sept critères d'une 1.0.0, l'état de chacun et le test
  qui le prouve, ou « non prouvé ». Cette version et les suivantes portent sur eux.
- La feuille de route note un défaut connu laissé en l'état (`minimum_completeness`
  accepte un booléen) et les découpages de fichiers proposés, dont aucun n'est fait
  dans cette version.
### Sauvegarde planifiée

- **Une sauvegarde complète par jour, sans rien régler** : un service `backup-schedule`,
  lancé avec l'installation, écrit chaque jour une archive `auto-mailpilot-….tar` dans
  `./backups`, la première à la prochaine heure réglée. Il n'a pas accès à Docker : il lit les mêmes
  volumes que la sauvegarde manuelle, en lecture seule, et lance le même script.
- **Vérifiée, puis rotation** : l'archive est relue contre son manifeste ; ensuite
  seulement, les archives planifiées les plus anciennes sont retirées (`BACKUP_KEEP`, 7
  par défaut). Une sauvegarde qui échoue ne retire rien et est retentée toutes les
  heures (la nouvelle tentative est dans le script, aucun test ne la joue). Les archives faites à la main ou avant une mise à jour ne sont jamais retirées.
- **Corrigé** : le script de sauvegarde ne retirait pas son dossier de travail. Sans
  effet pour une sauvegarde lancée à la main, dont le conteneur disparaît.
- **Réglages** : `BACKUP_AT` (heure, `03:00` par défaut, `off` pour l'arrêter),
  `BACKUP_KEEP`, `TZ`. Une sauvegarde tout de suite :
  `docker compose run --rm backup-schedule --once`.
- **Visible dans Paramètres** : une carte « Sauvegardes » donne la date, la taille et le
  nom de la dernière archive, l'heure réglée, et dit en clair si la sauvegarde a échoué,
  si le service s'est arrêté, s'il est désactivé ou absent de l'installation.
- **Administrateurs prévenus** : un échec, ou un service arrêté, leur est écrit par
  e-mail depuis le compte d'envoi de l'application (à défaut, une boîte connectée), une
  fois par jour tant que le problème dure. Ce que `tar` écrit n'est ni affiché ni
  envoyé : ces lignes peuvent nommer les documents d'une organisation.
  L'envoi a été constaté à la main sur une installation d'essai (un e-mail pour deux
  passages) ; la CI ne joue pas la tâche horaire qui le déclenche.
- **À savoir à la mise à jour** : le service vient avec le nouveau `docker-compose.yml`.
  Une installation qui garde son ancien fichier continue de fonctionner, sans sauvegarde
  planifiée. Le nouveau fichier demande des images 0.12 ou plus. Une installation compte un service de plus (huit sans la boîte des exemples).
### Compte d'envoi de l'application

- **L'adresse suffit** : dans Paramètres, le compte d'envoi se règle comme une boîte
  e-mail. On saisit l'adresse ; le service (Gmail, OVH, Infomaniak…) est reconnu, son
  serveur d'envoi est rempli, ses étapes et le lien vers le mot de passe d'application
  sont affichés. Serveur, port, sécurité et identifiant restent à un bouton
  (« Régler le serveur moi-même ») et s'ouvrent seuls quand le service n'est pas reconnu.
- Un serveur saisi à la main n'est jamais remplacé ni masqué ; revenir à l'adresse
  enregistrée rétablit le serveur enregistré.
- **Corrigé** : après un changement d'adresse ou de serveur, le formulaire promettait de
  conserver le mot de passe alors que le serveur l'oublie. Il le redemande désormais.
- Aucun changement d'API ni de données.
### Travaux d'arrière-plan

- **Reprise prouvée avec un vrai broker** : la CI lance un vrai worker Celery sur un vrai
  Redis, lui donne un dossier à traiter (étapes vidées, sauf l'envoi de la réponse) et le tue
  en cours d'étape. Deux cas : le
  processus qui exécute la tâche est tué (le worker la reprend aussitôt) ; le worker
  entier est tué (Redis redonne la tâche à un second worker une fois le délai de
  redistribution écoulé). Dans les deux, le dossier est terminé, l'étape interrompue a
  tourné deux fois, et un seul e-mail arrive au serveur de messagerie
  (`backend/tests/test_worker_death_with_broker.py`, job `postgres`). Aucun changement
  dans l'application.
### Retour à la version précédente

- **Procédure écrite** : `docs/installation.md` dit comment revenir d'une version à la
  précédente — par la sauvegarde d'avant la mise à jour, restaurée sous l'ancien fichier
  Compose —, quelle archive choisir et ce qui est perdu en le faisant.
- **Jouée par la CI** (job `return`) : la version publiée précédente, avec des données,
  est sauvegardée, mise à jour vers le commit testé avec une migration de plus (ajoutée
  pour l'essai : c'est elle qui rend le retour nécessaire), utilisée, puis ramenée en
  arrière. Image en service, empreinte, objets stockés, révision de migration et
  version servie doivent être ceux d'avant la mise à jour.
- **Migrations** : chacune de celles écrites depuis la 0.9.0 est descendue puis remontée
  une à une, à partir du schéma que le code de la 0.9.0 construisait ; le schéma doit
  être le même avant et après (job `postgres`). Ce test juge le schéma sur une base
  vide, pas les données ; et descendre une migration n'est pas le chemin du retour, qui
  passe par la restauration.
- Non joué : l'archive écrite par le bouton « Mettre à jour », un retour de plusieurs
  versions. Une archive ne porte pas la révision de son schéma : restaurer sous une
  ancienne version une archive écrite par une plus récente n'est pas refusé.
- Aucun changement dans l'application.

### API

- **Dix réponses décrites dans le contrat** au lieu d'un dictionnaire sans forme : règles
  de décision d'un type de dossier, règles de validation d'un champ (trois réponses),
  valeurs et erreurs d'un document généré, entrée d'un essai, corps d'exemple d'un
  connecteur, lignes de l'export JSON, cible d'un mapping. Le contrat nomme leurs clés ;
  **le serveur renvoie la valeur stockée sans y toucher**, à l'octet près : ni clé
  ajoutée, retirée ou déplacée, ni valeur convertie — un test le vérifie sur les types de ces champs (aucune réponse
  HTTP n'est comparée), y compris sur
  des valeurs qu'une validation aurait modifiées ou refusées. Le contrat décrit donc
  ces champs, il ne les impose pas : une ligne écrite hors de l'API avec une autre forme
  est renvoyée telle quelle, comme avant.
- **Champs sans forme : 35 dictionnaires opaques avant, 25 après**
  (`python -m app.openapi_export --free-fields`). Le compteur suit désormais les modèles
  nommés ; l'ancien en manquait quatre, d'où le « 31 » annoncé en 0.10.0. Il compte aussi
  les clés libres à l'intérieur des formes nouvelles : 13, surtout les règles de
  validation qu'un administrateur saisit à la main. Total listé : 38, chacun avec sa
  raison dans `backend/tests/answers_open_by_nature.json` ; un champ libre sans raison
  écrite fait échouer la CI.
- **Compatibilité contrôlée** : la CI compare le contrat à celui de la dernière version
  publiée. Dans une réponse : route, code de succès, type de contenu ou champ qui
  disparaît, type ou format qui change, valeur nouvelle dans une liste fermée, champ
  toujours présent qui peut maintenant manquer — échec, sauf si le changement est écrit,
  avec sa raison, dans `backend/tests/accepted_api_changes.json`. Ce fichier est vide :
  rien n'a été retiré depuis la 0.11.0. Hors contrôle : ce qu'une requête doit envoyer,
  et le corps des erreurs.
- **L'historique d'une décision n'est plus vide** : `GET /api/v1/reviews/{id}` renvoyait
  toujours `history: []`, parce que les événements étaient lus sous un autre nom
  (`human_review`) que celui sous lequel ils sont écrits (`review`). La réponse porte
  maintenant les événements journalisés sur cette décision, et sur elle seule : pas ceux
  des autres décisions du même dossier, qu'un relecteur n'a pas toujours le droit
  d'ouvrir. La décision prise depuis « À traiter » y figure avec son commentaire et le
  message écrit au correspondant. La forme de la réponse ne change pas. Aucun écran ne
  lit encore ce champ.
- **Chaque ouverture et chaque clôture d'une décision est journalisée sur la décision** :
  sept endroits ouvraient ou fermaient une décision sans rien écrire sur elle, d'où un
  historique à trous. Sont maintenant écrits : « Décision demandée. », suivi de sa
  raison, quand un contrôle, l'étape de revue, le choix du type de dossier ou la reprise
  en main après cinq e-mails en ouvre une ; « Décision retirée. », suivi de sa raison,
  quand le type est choisi (par une personne, dont le nom est gardé, ou par le moteur
  d'IA), que la boîte n'ouvre plus qu'un type, ou qu'une personne est intervenue ;
  « Décision close par l'approbation (ou le rejet) du dossier » quand on tranche depuis
  la fiche du dossier. Ces lignes apparaissent aussi dans le journal du dossier
  et dans le journal d'audit. **Seulement à partir de cette version** : les décisions
  ouvertes ou closes avant gardent leur trou, rien n'est reconstruit.

### Mise à jour depuis l'application

- **On voit où en est une mise à jour** : pendant qu'elle tourne, la carte de version de
  Paramètres montre ses trois étapes (sauvegarde complète, téléchargement des images,
  redémarrage de l'application), celle en cours, et une barre qui avance d'étape en
  étape. Après un échec, elle dit à quelle étape il s'est produit. L'état est lu dans le
  journal que l'outil de mise à jour écrit déjà : rien ne change dans ce qu'il fait.
- **Comment obtenir le bouton** : sans le conteneur de mise à jour, la carte montrait
  trois commandes à taper. Elle dit maintenant la commande à lancer une fois pour avoir
  le bouton « Mettre à jour », pourquoi elle n'est pas lancée d'office (ce conteneur
  détient l'accès à Docker), puis la mise à jour à la main.
- **Corrigé** : les barres de progression de l'interface n'annonçaient pas leur valeur
  aux lecteurs d'écran.
- **Prouvée jusqu'au bout** : la CI installe la version publiée précédente avec des
  données, sert les images du commit testé depuis un registre propre au job, presse
  « Mettre à jour » par l'API et juge l'installation à l'arrivée — images téléchargées
  et en service, migrations en tête (aucune ne sépare la 0.11.0 de cette version :
  l'application d'une migration par cette voie n'est pas exercée), mêmes données et mêmes documents qu'avant,
  sauvegarde complète vérifiée, scripts de l'installation remplacés, trois étapes
  affichées « faites ». Puis la même mise à jour avec une image introuvable : échec à
  l'étape des images pour cette raison, sauvegarde écrite, aucun conteneur redémarré.
  Enfin l'image revenue : la mise à jour va au bout avec le script de la version testée
  (job `self-update`, aucune image publiée pour la version testée).
- **Corrigé** : l'outil de mise à jour prenait la demande avant de dire qu'il
  travaillait ; pendant un instant, l'application pouvait afficher la fin de la mise à
  jour précédente. Il dit « en cours » d'abord.
- **Corrigé dans la CI** : le job `upgrade` affichait la révision de migration sans
  jamais la lire (la commande ne regardait aucune base). Elle est lue, et doit être en
  tête.
- **API** : `self_update.steps` dans `GET /api/v1/system/version` (`key` : `backup`,
  `images`, `restart` ; `status` : `pending`, `running`, `done`, `failed`).

### Intégration continue

- **Corrigé** : le job `package` pouvait échouer s'il tournait à 03:00 UTC.
  L'installation d'essai gardait l'heure de sauvegarde par défaut ; sa boucle
  écrivait alors une archive de plus, que l'étape « Scheduled backups » ne
  compte pas. Le job règle désormais `BACKUP_AT` à douze heures de son départ.
  L'échec n'a pas été reproduit : le correctif écarte la cause par construction.

## 0.11.0

Les défauts relevés en essayant la 0.10.0 à la main : versions d'un type de dossier,
comptes et mots de passe, adresse d'envoi de l'application, premier e-mail hors sujet,
relecture humaine après cinq e-mails, plusieurs types de dossier par boîte. Migrations
`0049` à `0052`, toutes réversibles.

### Corrections après relecture

- **Corrigé** : un dossier dont une personne a choisi le type n'est plus classé « Hors
  sujet » à la relecture (et son correspondant ne reçoit plus la réponse type).
- **Corrigé** : la demande « Cinq e-mails reçus sans intervention » est retirée après une
  décision même si quelqu'un l'avait prise ; le passage en relecture n'est inscrit qu'une
  fois au journal quand une autre demande était déjà ouverte.
- **Corrigé** : une notice « hors sujet » dont l'envoi a échoué n'empêche plus de prévenir
  ce correspondant le même jour (un nouvel essai par jour).
- Plusieurs phrases de ce journal disaient plus que le code : elles sont rectifiées
  (liens de mot de passe, dossiers décidés, appels d'IA, serveur d'envoi).

### Plusieurs types de dossier par boîte

- **Une boîte peut ouvrir plusieurs types de dossier** : en plus de son type principal,
  on coche d'autres types dans le formulaire de la boîte. Un avertissement dit ce que
  cela coûte : un appel au moteur d'IA à la première lecture de chaque conversation,
  refait à chaque nouvel e-mail ou relance tant que le type n'est pas choisi, et un choix
  laissé à une personne quand cet appel n'est pas assez sûr.
- **Aiguillage** : à la première lecture, le moteur d'IA choisit le type et donne sa
  certitude. Au-dessus du seuil de la boîte (70 % par défaut, réglable), le dossier prend
  ce type, et le choix est inscrit au journal. En dessous, sans moteur d'IA, ou si la
  réponse est inexploitable, le dossier passe dans « À traiter » avec le motif « Type de
  dossier à choisir » : rien n'est extrait, rien n'est demandé au correspondant, aucun
  type n'est pris au hasard.
- **Type corrigeable sur la fiche** : une personne habilitée à décider choisit le type, ou
  corrige celui du moteur d'IA, parmi ceux de la boîte (`PUT /api/v1/cases/{id}/case-type`).
  Les informations relevées avec l'ancien type sont effacées et le dossier est relu.
- **Corrigé** : le type de dossier donné à une boîte est maintenant vérifié comme
  appartenant à l'organisation (il ne l'était pas à la création ni à la modification).
- Migration `0052` (réversible) : `mailboxes.additional_case_type_ids`,
  `mailboxes.routing_threshold`, `cases.type_choice`. Les boîtes à un seul type et leurs
  dossiers ne changent pas.

### Relecture humaine après cinq e-mails

- **Une conversation qui s'éternise est confiée à une personne** : quand un dossier a reçu
  cinq e-mails sans décision humaine (valider, rejeter, corriger une valeur, répondre),
  il passe dans « À traiter » avec le motif « Cinq e-mails reçus sans intervention », et
  MailPilot n'envoie plus aucune réponse automatique. Ouvrir le dossier ou prendre la
  décision pour soi ne compte pas, ni ce qu'écrit un connecteur avec une clé d'API ; une
  décision remet le compte à zéro ; la demande est retirée au traitement suivant du
  dossier, même si quelqu'un l'avait prise. Un dossier bloqué reste bloqué, et un dossier
  que le traitement trouve complet n'est pas remis en relecture (mais ne reçoit plus de
  réponse automatique). Un dossier approuvé ou rejeté qui reçoit un nouvel e-mail est,
  comme avant, réévalué : il peut donc revenir en relecture au cinquième.
- **À savoir à la mise à jour** : un dossier qui compte déjà cinq e-mails sans décision
  passe dans « À traiter » à son prochain e-mail ou à sa prochaine relance.

### Messages hors sujet

- **Premier e-mail sans rapport avec le type de dossier** : quand moins de 40 % des
  informations attendues y sont trouvées (les informations indispensables, ou toutes s'il
  n'y en a aucune), le message est classé « Hors sujet ». Aucune pièce n'est demandée et
  aucun dossier ne reste en attente ; le message reste visible dans la liste, avec son
  statut et son filtre. Seul le premier e-mail d'une conversation est jugé, et une
  vérification qui demande une personne (pièce illisible, contrôle à valider) passe avant.
- **Réponse type** : l'expéditeur reçoit « Votre message n'a pas été traité », avec la
  liste de ce qu'il faut envoyer pour ouvrir un dossier. Elle part une seule fois par
  expéditeur et par boîte sur 24 heures, 20 fois par heure et par boîte au plus, jamais à
  un message automatique (`Auto-Submitted`, `Precedence`, `List-Id`, `no-reply`,
  `mailer-daemon`…), et seulement si les réponses automatiques sont activées.
- **Réglable par type de dossier** : le seuil (0 % désactive le classement), l'envoi de la
  réponse et son texte, dans les règles de décision et les réponses automatiques.
- **Requalification** : sur la fiche, « Requalifier en dossier » fait du message un
  dossier comme les autres (`POST /api/v1/cases/{id}/requalify`, droit de décision) ;
  l'action est inscrite au journal. Migration `0051` (réversible) : `cases.relevance`.
- **Corrigé** : un e-mail dont l'objet contient des accents écrits en octets bruts, sans
  encodage déclaré, arrêtait la réception (erreur 500) ; il est maintenant lu.

### Comptes et mots de passe

- **Invitation** : quand le compte d'envoi de l'application est réglé, un nouveau compte
  est créé sans mot de passe ; la personne reçoit un lien valable 72 heures et choisit
  elle-même le sien. L'administrateur ne le connaît jamais. La liste signale les
  invitations en attente et permet de les renvoyer.
- **Mot de passe provisoire** : sans compte d'envoi, ou au choix, l'administrateur donne un
  mot de passe provisoire. À la première connexion, la personne doit le remplacer avant
  tout autre écran et toute autre route de l'API (refus `password_change_required`),
  hors renouvellement de session et déconnexion.
  Le mot de passe écrit par `python -m app.reset_password` est provisoire lui aussi.
- **Mot de passe oublié** : l'écran de connexion propose un lien « Mot de passe oublié ? »
  quand un message peut être envoyé. La réponse est la même que l'adresse ait un compte
  ou non, et elle est donnée avant toute recherche ; un seul message part par compte
  toutes les deux minutes, trois par heure au plus, et les demandes sont limitées à 5 par
  minute et par adresse d'appel. Une demande faite par un inconnu n'annule pas une
  invitation en attente.
- **Réinitialisation par un administrateur** : « Nouveau mot de passe » envoie un lien
  valable une heure, ferme les sessions du compte et retire tout de suite l'ancien mot
  de passe ; au choix, ou sans compte d'envoi, il donne un mot de passe provisoire,
  affiché en clair et que l'application peut générer. Son propre mot de passe ne se
  change que depuis Paramètres, où l'actuel est demandé.
- **Sessions fermées pour de bon** : après un changement de mot de passe, le jeton
  d'accès encore en main est refusé aussitôt, sans attendre sa fin (15 minutes
  auparavant).
- **Connexion** : le temps de réponse est le même qu'un compte existe ou non.
- **Liens à usage unique** : un lien ne sert qu'une fois, dans son délai ; un lien
  envoyé par un administrateur remplace les précédents, alors que ceux de « Mot de passe
  oublié » (trois par heure au plus) restent valables côte à côte, pour qu'un tiers ne
  puisse pas annuler le lien d'autrui ; seule l'empreinte d'un lien est conservée. Le secret est placé
  après le « # » de l'adresse et la quitte dès l'ouverture de la page. Choisir un mot de
  passe ferme toutes les sessions du compte et s'inscrit au journal.
- **Règle** : 12 caractères au moins, pas le nom ni l'adresse de la personne (provisoire
  compris), pas le mot de passe provisoire. Aucune règle de composition.
- **API** : `GET /api/v1/auth/options`, `POST /api/v1/auth/password/forgot`, `/link`,
  `/reset`, `GET /api/v1/users/password-options`,
  `POST /api/v1/users/{id}/password-link` ; `password` devient facultatif dans
  `POST /api/v1/users` ; `must_change_password` et `invitation_pending` dans les réponses
  de compte. Migration `0050`, réversible.

### Paramètres

- **Compte d'envoi de l'application** : une carte de Paramètres règle le compte SMTP propre
  à MailPilot, distinct des boîtes e-mail connectées. Il servira aux invitations et aux
  liens de mot de passe ; il porte déjà les alertes de nouvelle version adressées aux
  administrateurs, avec repli sur une boîte connectée s'il est absent ou en panne. Sans
  ce réglage, rien n'échoue : ce qui en dépend n'est pas proposé.
- **E-mail d'essai** : un bouton envoie un message d'essai à l'adresse du compte qui le
  demande, et à personne d'autre. Le compte passe de « À vérifier » à « Vérifié » quand
  l'essai est parti, et y revient dès qu'il est modifié ou qu'un essai échoue. L'échec dit
  pourquoi (identifiant refusé, serveur injoignable, sécurité inadaptée au port, délai
  dépassé) sans reprendre les mots du serveur ; il est inscrit au journal.
- **Secret protégé** : le mot de passe est chiffré comme ceux des boîtes, compté par la
  vérification des sauvegardes, et n'est renvoyé par aucune réponse de l'API ni inscrit au
  journal. Il ne suit pas le compte vers un autre serveur ou un autre identifiant : il
  faut alors le saisir à nouveau. Les services de l'installation elle-même, désignés
  par leur nom, et la plage des métadonnées sont refusés comme serveur d'envoi (une
  adresse IP privée reste acceptée, pour un relais interne) ; un envoi est borné à 30 secondes.
- **API** : `GET`, `PUT`, `DELETE /api/v1/settings/sender` et
  `POST /api/v1/settings/sender/test` (5 essais par minute), réservés au droit
  « gérer les paramètres ». Migration `0049`, réversible.

### Sécurité

- **Une erreur de validation ne renvoie plus la valeur saisie** : la réponse 422 dit quel
  champ est refusé et pourquoi, sans recopier ce qui a été tapé — qui pouvait être un
  mot de passe. Changement d'API : `detail[].input` n'existe plus. Une règle de saisie
  qui refuse une valeur répond désormais 422 au lieu de 500.

### Intégration continue

- La CI se joue une fois par pull request et une fois sur `main` après fusion : une
  branche poussée avec sa pull request ouverte n'est plus jouée deux fois, et un nouveau
  push arrête le passage précédent.

### Utilisateurs

- **Chaque rôle est expliqué** : à la création d'un compte, sous le choix du rôle, et dans
  la liste par le bouton « i » à côté du rôle de chaque compte : sa description, le nombre
  de droits, puis, groupe par groupe, combien il en accorde ; chaque groupe se déplie pour
  lister les droits accordés et ceux qui ne le sont pas. Ce texte est construit à partir des
  permissions que le rôle porte réellement — celles que le serveur vérifie —, y compris
  pour les rôles créés par l'organisation.
- **Une icône par rôle** : administrateur, relecteur, opérateur et lecteur ont chacun la
  leur à côté du nom du compte ; les rôles de l'organisation en partagent une cinquième.
- **Recherche et filtres** : par nom ou adresse (sans tenir compte des majuscules ni des
  accents), par rôle et par état (actifs, désactivés), avec le nombre de comptes affichés.
  La liste charge désormais jusqu'à 100 comptes au lieu de 25 ; au-delà, l'écran dit que
  la recherche ne porte que sur les comptes chargés.

### Dossiers

- **Le type de dossier est sur la fiche** : le résumé d'un dossier nomme son type et la
  version appliquée (« Onboarding fournisseur — Version 1 »), et précise quand les
  nouveaux dossiers utilisent désormais une autre version. Le nom mène à la configuration
  pour les comptes qui peuvent la lire.
- **API** : `case_type` (`id`, `name`, `version`, `is_active`, `active_version`) dans la
  réponse de `GET /api/v1/cases/{id}`.

### Types de dossier

- **Enregistrer un brouillon se voit** : le bouton « Enregistrer toute la configuration »
  enregistrait bien, mais rien ne changeait à l'écran, et il fallait descendre plusieurs
  écrans pour le trouver. Il s'appelle « Enregistrer le brouillon », reste visible en bas
  de la fenêtre tant que le formulaire l'est, et une ligne à côté dit « Aucune
  modification à enregistrer », « Modifications non enregistrées » puis « Brouillon
  enregistré à 14:32. Pas encore en vigueur : publiez-le. »
- **Publier n'oublie plus ce qui vient d'être tapé** : « Publier » publiait ce que le
  serveur avait enregistré, sans les modifications encore dans le formulaire. Il attend
  maintenant que le brouillon soit enregistré et le dit. Fermer ou recharger la page avec
  des modifications non enregistrées demande confirmation.
- **La version en vigueur est nommée** : sur la liste (« Version 2 · En vigueur », avec
  « Version 3 · Brouillon » à côté si un brouillon est en cours), dans l'en-tête de la
  fiche (« Version 2 · En vigueur ») et dans l'historique, où chaque version est « En
  vigueur », « Remplacée » ou « Brouillon », avec sa date de publication. Auparavant
  toutes les versions publiées portaient le même mot « Publié », et l'en-tête ne disait
  pas quelle version était à l'écran.
- **Revenir à une version précédente** : « Remettre en vigueur » sur une version
  remplacée, après confirmation. Les nouveaux dossiers l'utilisent, les boîtes e-mail du
  type suivent, les dossiers ouverts gardent leur version.
- **Boîtes e-mail** : le type d'une boîte s'affiche même quand un brouillon plus récent
  existe (la colonne restait vide) ; la liste de choix propose la version en vigueur.
- **API** : `active_version` et `active_version_id` sur les types de dossier disent quelle
  version les nouveaux dossiers utilisent ; `POST /api/v1/case-types/{id}/activate` remet
  une version publiée en vigueur (409 `case_type_version_not_published` sur un brouillon),
  les boîtes e-mail du type suivent et le journal d'activité note qui l'a fait, depuis
  quelle version et vers laquelle. La liste des types montre, pour chaque type, son
  brouillon en cours, sinon la version en vigueur — plus la dernière version publiée, qui
  peut avoir été remplacée. Aucune migration.

## 0.10.0

Ce que la 0.9.0 annonçait est maintenant vrai dans le code : des exemples qu'on retire,
un contrat d'API qui type toute l'interface, une suite réellement jouée sur PostgreSQL,
un traitement qui survit à la mort de son worker. Aucune nouvelle fonction métier.

### Premier lancement

- **Un dossier ouvert à l'instant où la liste s'affiche s'ouvre bien** : la liste des
  dossiers demandait au routeur sa propre adresse en arrivant ; un clic sur une référence
  avant la fin de cette navigation laissait la liste à l'écran sous l'adresse et le fil
  d'Ariane « Détail » du dossier. Reproduit 16 fois sur 16 sur la 0.9.0, 0 fois sur 48
  après correction. L'adresse est maintenant écrite dans l'historique, sans navigation.
  Même correction sur « À traiter ».
- **Mise en route cohérente** : « deux étapes », comptées sur 2, numérotées 1 et 2.
  L'essai facultatif sur les exemples ne porte plus de numéro.

### Exemples

- **Boîte des exemples marquée** : les règles fixes qui lisent les exemples sans moteur
  d'IA suivent une marque posée par l'application, plus un nom. Une vraie boîte nommée
  « Démonstration Mailpit » n'était lue par ces règles que par son nom ; ce nom est
  désormais réservé, et la boîte des exemples ne se modifie plus.
- **Migration** : une colonne `mailboxes.is_example`, appliquée au démarrage. Les boîtes
  créées par le chargement des exemples reçoivent la marque ; une vraie boîte qui porte le
  nom réservé le garde et reste une boîte ordinaire.
- **API** : `is_example` apparaît sur les boîtes ; `POST /api/v1/demo/mailbox` prépare la
  boîte des exemples ; créer ou renommer une boîte avec le nom réservé renvoie 422
  (`mailbox_name_reserved`), modifier la boîte des exemples 409
  (`mailbox_example_read_only`).
- **Retirer les exemples** : un bouton, dans la mise en route et sur la ligne de la boîte
  des exemples, supprime les dossiers d'exemple, leurs e-mails et pièces jointes, la boîte
  de démonstration, ainsi que la procédure et les modèles de documents livrés avec eux
  s'ils n'ont pas été modifiés et qu'aucun vrai dossier ne s'en sert. Le journal d'activité
  est conservé et note le retrait. L'étape « exemples » disparaît de la mise en route ;
  recharger les exemples reste possible en ligne de commande.
- **API** : `POST /api/v1/demo/remove` (permission `settings.manage`) ; l'état des
  exemples peut valoir `removed`.
- **Mailpit facultatif** : `MAIL_CATCHER=0` dans `.env` ne lance plus la boîte de réception
  des exemples (sept services au lieu de huit). L'application le constate : la mise en
  route ne propose plus les exemples, et `POST /api/v1/demo/load` répond 409
  (`demo_mail_catcher_absent`) au lieu d'échouer en cours de chargement. Par défaut rien
  ne change : Mailpit reste lancé. `/setup/checklist` gagne `examples_available`.

### Traitement d'un dossier

- **Repris après la mort d'un worker** : le traitement d'un dossier est rendu à un autre
  worker et reprend à l'étape interrompue. Sa réponse au correspondant est enregistrée
  avant de partir : elle part une fois au plus, et un envoi interrompu est signalé sur le
  dossier au lieu d'être renvoyé. Trois interruptions à la même étape mettent le dossier
  en échec. Avant, un dossier interrompu restait « en cours » jusqu'à une relance à la main.

- **Un traitement en cours n'est jamais relancé** : un `TASK_REDELIVERY_SECONDS` réglé
  plus court que la durée maximale d'une tâche aurait rendu à un second worker un
  traitement encore vivant, compté alors comme interrompu. Le délai appliqué est
  relevé juste au-dessus de cette durée, et le worker le dit à son démarrage. Rien ne
  change avec les valeurs par défaut.

### Tests sur PostgreSQL

- **Corrigé avant publication** : l'étape de CI qui lance la suite sur PostgreSQL passait
  sa sortie à `tee` sans `pipefail` ; un test rouge ou un compte faux la laissait verte.
  Elle échoue maintenant avec la suite.

- **Plus de remplacement caché** : la suite ne remplace plus `create_engine` quand elle
  tourne sur PostgreSQL. Un test obtient sa base par la fixture `database_engine`, et
  seulement par elle ; 58 ouvertures de base écrites dans 39 fichiers de tests y passent.
- **Le schéma des migrations** : sur PostgreSQL, la base des tests est construite par
  `alembic upgrade head`, comme une installation, et non par les modèles.
- **Le compte fait foi** : chaque connexion ouverte par un test est relevée. Sur
  PostgreSQL, un test qui ouvre SQLite échoue (sauf marqué `sqlite_only`), et la suite se
  termine sur le compte — « 725 tests opened a PostgreSQL connection, of 725 that touch
  the application's database » — qui la fait échouer s'il n'est pas égal.

### Adresse du visiteur

- **Plus de patch interne** : l'adresse du visiteur transmise à l'API n'est plus écrite
  en remplaçant `http.Server.prototype.emit`, mais par deux canaux de diagnostic publics
  de Node.js (`http.server.request.start`, `net.server.listen`). Rien de Next.js n'est
  touché. Un contrôle de CI lance le vrai serveur Next devant une fausse API et échoue si
  celle-ci lit l'adresse prétendue par le visiteur — demande ordinaire, upgrade WebSocket
  envoyé en tout premier, attente de `100-continue`.

### Contrat d'API

- **Schémas de réponse** : les routes de configuration, de comptes, de mise en route, de
  santé, de journal et de tableau de bord déclarent ce qu'elles répondent (32 routes). Un
  test échoue si une route JSON est ajoutée sans schéma ; la liste de celles qui restent
  à faire ne peut que diminuer. La forme des réponses ne change pas.
- **Intégrations, procédures, modèles de documents** : 24 routes de plus déclarent leur
  réponse. **Changement** : les listes et fiches de procédures et de modèles ne renvoient
  plus `storage_key` (l'emplacement interne du fichier) ni `organization_id` ; aucun écran
  ne les lisait.
- **Dossiers, revues, e-mails** : les 27 dernières routes déclarent leur réponse ; les
  téléchargements disent qu'ils redirigent, l'export qu'il répond du CSV. Le contrôle est
  désormais strict : plus aucune route JSON sans schéma, et aucune liste d'exceptions.
- **Corrigé** : `POST /api/v1/emails/ingest` répondait 500 à tout message.
- **Écrans typés par le contrat** : `api.get/post/put/patch/delete` prend le chemin tel
  qu'il est écrit dans le contrat et répond le type que le serveur déclare ; une route
  inconnue, une méthode absente, un identifiant manquant ou un champ de corps erroné ne
  compilent plus. Les écrans sont convertis dossier par dossier, et leurs types écrits à
  la main supprimés.
- **Contrat précisé là où les écrans le lisaient à l'aveugle** : listes fermées
  (`payload_kind`, `provider`, `smtp_security`, `field_type`) et modèles nommés à la place
  des dictionnaires libres (modèles de réponse d'un type, essai d'une configuration,
  catalogue, essais du bac à sable, portail, pièces d'un dossier, historique d'un
  problème, réglages). Trois réponses changent : `constraints` du portail vaut `null` et
  non `{}` quand le lien n'est plus valable ; `input_snapshot` d'un document non généré
  porte ses clés à `null` ; `metrics` d'un essai ne porte que ses clés déclarées.
- **Plus aucun type de réponse d'API écrit à la main** : les derniers appels passent par
  l'appel typé ; `apiJson<T>` et `apiList<T>` n'existent plus, un écran ne peut plus
  donner lui-même le type d'une réponse. Le compte et sa commande sont dans
  `docs/developpement.md`.

### Installation

- **Le fichier d'installation redevient une configuration** : les scripts de sauvegarde,
  de restauration et de mise à jour quittent `docker-compose.yml` (545 lignes → 272) pour
  l'image (`backend/tools/`). Le service `init` les dépose à chaque démarrage dans un
  volume `tools`, que les services `backup`, `restore` et `updater` lisent sans pouvoir
  y écrire. Mêmes commandes qu'avant.
- **Plus de crochet d'essai dans ce qui est livré** : `MAILPILOT_RESTORE_FAIL_AT` et
  `MAILPILOT_RESTORE_CUT_AT` n'existent plus. La CI casse toujours la restauration à
  chaque étape, par un script du dépôt qui lit celui de l'image comme une bibliothèque.
- **Ce que cela déplace** : les scripts que lancent `backup`, `restore` (en root) et
  `updater` (qui détient l'accès à Docker) viennent maintenant de l'image de l'API, et
  non plus du fichier Compose posé sur le serveur. Le nouveau fichier Compose demande
  donc des images 0.10 ou plus : avec une version antérieure épinglée, `/tools` reste
  vide et la sauvegarde s'arrête sur « No such file ».
- **Rien à faire pour une installation 0.9** : son fichier Compose, qui porte ses propres
  scripts, continue de fonctionner avec les nouvelles images ; la CI joue la mise à jour
  dans les deux cas (fichier gardé, fichier remplacé).

### Mise à jour

- Une migration de base (`0048`, la marque « exemple » des boîtes), appliquée au
  démarrage et réversible.
- **Rien d'obligatoire** : le `docker-compose.yml` d'une 0.9 continue de fonctionner avec
  les images 0.10. Le nouveau fichier, sans script embarqué, demande des images 0.10 ou
  plus et crée un volume `tools`.
- Nouveau réglage : `MAIL_CATCHER=0` pour ne plus lancer la boîte des exemples. Aucun
  réglage retiré.
- **API** : les procédures et modèles ne renvoient plus `storage_key` ni
  `organization_id` ; `constraints` du portail vaut `null` quand il n'y en a pas ; les
  `metrics` d'un essai d'e-mail ne portent que leurs champs déclarés.
- Un `TASK_REDELIVERY_SECONDS` plus court que la durée maximale d'une tâche est relevé
  au démarrage du worker, qui le dit dans son journal.

### À savoir

- La reprise après la mort d'un worker est prouvée en tuant un vrai processus ; la
  redistribution de la tâche par Redis et Celery l'est depuis la 0.12.0. Un message
  interrompu en plein envoi n'est pas renvoyé : le dossier le signale.
- La mise à jour depuis l'application n'est jugée en CI que jusqu'à sa sauvegarde ; la
  suite télécharge des images publiées.
- 31 champs des réponses de l'API restent des dictionnaires libres.
- Si les scripts de sauvegarde ne peuvent pas être déposés dans le volume `tools`,
  l'application démarre quand même et l'écrit dans le journal du service `init`.
- La sauvegarde reste manuelle, sans planification ni rotation.

## 0.9.0

Une installation sûre par défaut, une restauration qui ne laisse rien à moitié fait, et
des exemples visibles sans moteur d'IA. Aucune nouvelle fonction métier.

### Correctif à connaître

- **Installation neuve qui ne démarre pas** : jusqu'à la 0.8.0, une installation neuve sur
  soixante-quatre restait bloquée, le stockage des documents étant déclaré « unhealthy »
  alors qu'il fonctionnait. Le contrôle de santé échouait quand le mot de passe tiré au
  premier démarrage commençait par un tiret. Les installations qui ont démarré ne sont pas
  concernées.

### Sécurité par défaut

- **Ports fermés** : le stockage des documents et la boîte des exemples n'écoutent plus que
  sur la machine elle-même. Une installation par défaut ne publie que le port 3000.
  `STORAGE_BIND=0.0.0.0` et `MAIL_CATCHER_BIND=0.0.0.0` les rouvrent.
- **Premier compte** : l'écran de création est refusé hors de la machine et de son réseau
  local tant que `SETUP_TOKEN` est vide.
- **Limite de connexion** : les connexions réussies ne sont plus comptées, et le blocage sec
  devient un délai progressif. Dix échecs d'un tiers n'empêchent plus le titulaire d'entrer.
- **Adresse du visiteur** : elle est lue sans réglage derrière le frontend interne.
- **Image web** : elle ne contient plus `npm` ; ses paquets système sont à jour.

### Sauvegarde, restauration, mise à jour

- **Restauration atomique** : les documents et les secrets sont extraits à côté, puis
  permutés après la base. Une restauration interrompue rend l'installation telle qu'elle
  était.
- **Mise à jour depuis l'application** : elle écrit d'abord une sauvegarde complète (base,
  documents, secrets), plus seulement la base.

### Premier lancement

- **« Voir les exemples sans IA »** : les cinq dossiers d'exemple se chargent sans clé ni
  moteur d'IA, par des règles fixes réservées à la boîte des exemples.

### Travaux d'arrière-plan

- **Limite de temps** : une tâche est arrêtée au bout de `TASK_TIME_LIMIT_SECONDS`
  (1 800 par défaut).
- **Reprise** : la relève d'une boîte, le chargement des exemples et l'indexation d'une
  procédure sont repris si le worker meurt, après `TASK_REDELIVERY_SECONDS` (3 600 par
  défaut). Les tâches qui envoient un e-mail et le traitement d'un message ne sont jamais
  rejoués automatiquement.

### Qualité

- **Publication** : une étiquette posée sur un commit dont la CI n'est pas verte ne publie
  rien.
- **PostgreSQL** : toute la suite backend tourne aussi sur PostgreSQL à chaque changement.
- **Mise à jour N-1 → N** : la CI installe la version précédente avec ses exemples, passe à
  la version courante et compare les empreintes.
- **Premier lancement** : il est joué dans un navigateur sur l'installation packagée.
- **Restauration** : elle est cassée exprès à chaque étape, l'empreinte d'origine doit
  revenir.
- **Dépendances** : Dependabot propose les mises à jour ; les deux images sont analysées,
  une faille haute ou critique corrigeable bloque la CI.
- **Interface** : plus aucune page au-dessus de 400 lignes ; types de l'API générés depuis
  le contrat du serveur et vérifiés en CI ; `cn` et `shadcn` hors des dépendances
  d'exécution.
- **Documentation** : trois notes de décision dans `docs/adr/`.

### Mise à jour

- Aucune migration de base.
- **Remplace ton `docker-compose.yml`** par celui de cette version : le correctif du
  stockage, les ports fermés et la restauration atomique s'y trouvent.
- Si tu ouvrais le stockage (port 9000) ou la boîte des exemples (port 8025) depuis une autre
  machine, ajoute `STORAGE_BIND=0.0.0.0` ou `MAIL_CATCHER_BIND=0.0.0.0` à ton `.env`.
- **API** : `demo_needs_ai_engine` disparaît de l'état du premier lancement.
- Le dossier `infrastructure/azure`, non maintenu, est retiré du dépôt.

### À savoir

- Sous Docker Desktop, tout visiteur paraît local : sur un tel poste ouvert à Internet,
  définis `SETUP_TOKEN`.
- Le traitement d'un message interrompu par la mort d'un worker n'est pas remis en file
  automatiquement.
- Les types générés ne couvrent encore que les réponses que le serveur décrit : 65 routes
  sur 156.
- La sauvegarde reste manuelle, sans planification ni rotation.
- Le film de présentation n'est plus dans le dépôt.
