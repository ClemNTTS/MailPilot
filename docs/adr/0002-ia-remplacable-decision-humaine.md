# 0002 — Le moteur d’IA se remplace, la décision reste à une personne

État : en vigueur.

## Contexte

L’extraction des champs d’un e-mail est faite par un modèle de langage. Les modèles
changent vite, coûtent, et certains utilisateurs ne peuvent rien envoyer hors de leur
machine. Un modèle se trompe aussi avec assurance.

## Décision

- Le moteur est un réglage de l’organisation : un service en ligne, un modèle local
  (Ollama) ou des règles fixes sans IA. Le reste de l’application ne connaît qu’un
  résultat : des champs, chacun avec le passage de l’e-mail ou de la pièce d’où il vient.
- Les tests et la CI tournent avec les règles fixes (`EXTRACTION_PROVIDER=deterministic`) :
  aucun appel à un fournisseur, des résultats identiques d’un lancement à l’autre.
- Aucune décision qui engage (valider, rejeter, écrire au correspondant) n’est prise par
  le modèle. Il propose ; des contrôles écrits par l’utilisateur disent si le dossier est
  complet ; une personne décide, et le journal d’activité garde qui et quand.

## Écarté

- **Un seul fournisseur, appelé partout.** Plus simple, mais l’application ne
  fonctionnerait plus le jour où il change ses prix ou ses modèles, ni hors ligne.
- **La validation automatique au-dessus d’un seuil de confiance.** Le score qu’un modèle
  se donne n’est pas une probabilité d’avoir raison.

## Ce que cela coûte

- Les règles fixes ne lisent bien que les exemples fournis : sans moteur d’IA, les
  e-mails réels ne sont pas traités, et l’écran le dit.
- La qualité dépend du modèle choisi ; elle se mesure avec le jeu de
  [docs/evaluation.md](../evaluation.md), pas avec la suite de tests.
- Chaque dossier demande un geste humain : c’est voulu, et c’est une limite de débit.
