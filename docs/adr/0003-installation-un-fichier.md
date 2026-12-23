# 0003 — Une installation en un fichier Compose, sauvegardée et restaurée en entier

État : en vigueur.

## Contexte

L’utilisateur visé n’est pas administrateur système. Il doit installer, mettre à jour,
sauvegarder et revenir en arrière sans connaître Docker, et une installation par défaut
ne doit rien exposer qu’il n’a pas choisi.

## Décision

- Un fichier `docker-compose.yml` publié avec chaque version suffit : images, base,
  stockage des documents, file de tâches. Aucun `.env` n’est obligatoire ; les secrets
  sont créés au premier démarrage.
- Par défaut, seul le port de l’application est publié. Le stockage et la boîte de
  démonstration n’écoutent que sur la machine ; le premier compte ne se crée que depuis
  elle, ou avec un code.
- Une sauvegarde est une archive unique : base, documents, secrets, version, sommes de
  contrôle. La restauration prépare tout à côté, remplace, et ne garde le résultat que si
  chaque étape a réussi ; coupée en route, elle remet l’état d’origine au lancement
  suivant. La mise à jour depuis l’application écrit cette archive avant de commencer.
- La CI le prouve sur une vraie installation : restauration cassée à chaque étape,
  mise à jour depuis la version précédente, empreinte des données comparée.

## Écarté

- **Kubernetes ou un service managé par défaut.** Hors de portée de l’utilisateur visé ;
  rien n’empêche de déployer les mêmes images ailleurs.
- **Sauvegarder la base seule.** Une base sans ses documents ni la clé qui déchiffre ses
  secrets ne se restaure pas.
- **Un chiffrement d’archive maison.** L’archive contient des secrets : elle se protège
  comme eux, avec les outils du système, pas avec un format inventé ici.

## Ce que cela coûte

- Une seule machine : pas de haute disponibilité, et la restauration arrête le service.
- Pendant le remplacement, l’état d’origine n’existe qu’une fois, sur le même disque.
- L’archive n’est pas chiffrée : la mettre à l’abri est à la charge de l’utilisateur.
