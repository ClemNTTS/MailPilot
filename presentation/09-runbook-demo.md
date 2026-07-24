# Runbook de démonstration

## Objectif

Faire comprendre en 15 minutes que MailPilot automatise un parcours réel tout en rendant les décisions vérifiables.

## Préparation, 30 minutes avant

- Vérifier les services avec `docker compose ps`.
- Ouvrir MailPilot et Mailpit dans deux onglets.
- Vérifier la boîte de démonstration et lancer son diagnostic.
- Vérifier qu’un type `Onboarding fournisseur` est publié.
- Vérifier les champs obligatoires : raison sociale, immatriculation, adresse, contact, IBAN, titulaire du compte.
- Vérifier qu’une procédure est indexée et qu’un template DOCX est publié.
- Réinitialiser uniquement les données de démonstration prévues.
- Fermer les outils techniques avant l’arrivée du public.

## Déroulé, 15 minutes

### 0:00–2:00 — Le problème

« Une boîte partagée reçoit des dossiers hétérogènes. Le travail difficile n’est pas seulement de lire un PDF : il faut savoir ce qui manque, vérifier les incohérences et garder une preuve de chaque décision. »

Montrer le dashboard et les statuts.

### 2:00–5:00 — Réception et extraction

Injecter `02-rib-manquant.eml`. Lancer ou attendre la synchronisation. Ouvrir le dossier créé et montrer :

- le fil d’e-mails ;
- les données extraites ;
- la source et la confiance ;
- le RIB manquant ;
- la timeline du pipeline.

### 5:00–7:00 — Complément automatique

Montrer dans Mailpit la demande de RIB. Insister sur la déduplication et le plafonnement. Injecter `03-reponse-rib-meme-fil.eml` puis montrer que le dossier initial est enrichi : aucun doublon.

### 7:00–10:00 — Contrôle et revue

Utiliser `04-titulaire-incoherent.eml`. Montrer :

- la validation IBAN ;
- l’écart entre raison sociale et titulaire ;
- la faible confiance ;
- la revue humaine et ses preuves.

Résoudre la revue avec un commentaire.

### 10:00–12:00 — Procédure citée

Ouvrir l’analyse RAG. Montrer l’extrait de procédure cité. Expliquer que l’absence de source suffisante est affichée explicitement.

### 12:00–14:00 — Document et audit

Générer la fiche fournisseur DOCX. Télécharger le document, puis ouvrir l’audit et retrouver : réception, extraction, correction, décision et génération.

### 14:00–15:00 — Conclusion

« MailPilot automatise le flux nominal, isole les exceptions et permet à chaque décision d’être retracée. Le bon pilote commence avec une boîte, un dossier et quelques règles. »

## Plans de secours

- IMAP indisponible : utiliser les fichiers `.eml` et la sandbox.
- Mistral indisponible : utiliser le double déterministe en précisant qu’il s’agit du mode de démonstration.
- Synchronisation lente : ouvrir un dossier préchargé, puis revenir sur la timeline.
- Génération bloquée : montrer un document déjà généré et son événement d’audit.
- Données incohérentes : ne pas masquer le cas ; l’utiliser pour démontrer la revue humaine.

## Questions de qualification à poser après la démo

- Quel volume mensuel de dossiers recevez-vous ?
- Combien de personnes interviennent et à quelles étapes ?
- Quels contrôles sont aujourd’hui les plus risqués ?
- Quels délais ou SLA devez-vous respecter ?
- Quel type de dossier ferait un bon pilote de six semaines ?
