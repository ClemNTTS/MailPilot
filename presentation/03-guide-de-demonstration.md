# Guide de démonstration

## Objectif de la démo

Faire constater que MailPilot ne se contente pas d’extraire du texte : il construit, contrôle et suit un dossier métier complet, en traitant correctement les cas normaux comme les exceptions.

## Préparation

1. Démarrer l’environnement : `docker compose up --build`.
2. Ouvrir l’application sur `http://localhost:3000/login` et Mailpit sur `http://localhost:8025`.
3. Se connecter avec le compte de démonstration indiqué dans le README du projet. Changer ce mot de passe en environnement partagé.
4. Vérifier que les services sont prêts et que le type de dossier fournisseur est disponible.
5. Prévoir un navigateur sans données sensibles ni identifiants de production à l’écran.

Pour jouer l’ensemble des scénarios de manière reproductible :

```powershell
cd backend
uv run python scripts/run_demo.py --local-mailpit --run-id presentation
```

## Parcours conseillé — 12 à 15 minutes

### 1. Poser le contexte — 1 minute

Présenter un e-mail fournisseur comme un point d’entrée non structuré. Expliquer que le but est de créer un dossier fiable, pas seulement de lire un document.

### 2. Montrer le dossier complet — 3 minutes

Utiliser `01-dossier-complet.eml`. Dans le dossier créé, mettre en évidence :

- les informations extraites ;
- les preuves et sources associées ;
- la validation de l’IBAN ;
- le statut de complétude ;
- le pipeline et son caractère relançable ;
- la réponse ou le document généré, si configuré.

### 3. Montrer le complément dans le même fil — 3 minutes

Charger `02-rib-manquant.eml`, puis `03-reponse-rib-meme-fil.eml`. Insister sur le fait que la réponse enrichit le **même** dossier au lieu d’en créer un nouveau. Vérifier le passage de l’état incomplet à l’état actualisé.

### 4. Montrer le contrôle humain — 3 minutes

Ouvrir le scénario `04-titulaire-incoherent.eml`. Montrer l’exception, la cause de l’incohérence entre l’entreprise et le titulaire, puis la revue humaine : affectation, verrouillage, commentaire, décision et événement d’audit.

### 5. Montrer la robustesse — 2 minutes

Choisir selon le temps :

- `05-document-illisible.eml` pour illustrer une extraction impossible et une revue ;
- `06-prompt-injection.eml` pour illustrer la détection d’une instruction malveillante traitée comme donnée non fiable.

### 6. Conclure — 1 minute

Revenir à la promesse : automatiser le travail répétitif tout en rendant les exceptions, les preuves et les décisions visibles.

## Parcours court — 5 minutes

Montrer seulement : dossier complet → RIB manquant → réponse dans le même fil → exception titulaire. Éviter les écrans de configuration, sauf si l’interlocuteur est technique.

## Plan B sans messagerie ni IA externe

La page **Sandbox** accepte un contenu d’e-mail ou un fichier `.eml` et permet d’observer extraction, preuves, validations, complétude, décision, RAG et aperçu de réponse sans créer de dossier de production ni envoyer d’e-mail. Le mode simulé est déterministe et n’appelle aucun fournisseur externe.

## Checklist juste avant la réunion

- [ ] Les conteneurs sont démarrés et les pages application/Mailpit s’ouvrent.
- [ ] Le compte de démonstration est accessible.
- [ ] Les six fichiers `.eml` et les pièces jointes sont disponibles dans `demo-assets/`.
- [ ] Les notifications, onglets et comptes personnels sont masqués.
- [ ] Le scénario complet a été rejoué une fois sur l’environnement.
- [ ] Une capture ou une vidéo de secours est prête si la démonstration est à fort enjeu.
