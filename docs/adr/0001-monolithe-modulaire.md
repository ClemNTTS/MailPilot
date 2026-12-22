# 0001 — Un seul serveur découpé en modules

État : en vigueur.

## Contexte

MailPilot relève des boîtes e-mail, lit les messages et leurs pièces jointes, range le
résultat en dossiers et le présente à une équipe. Le projet est tenu par une personne et
s’installe chez l’utilisateur, sur une machine.

## Décision

Un seul serveur FastAPI, découpé en modules par domaine (`backend/app/`), une seule base
PostgreSQL. Ce qui est long ou dépend d’un tiers (relève d’une boîte, lecture par l’IA,
indexation d’une procédure, envois) part dans des tâches Celery, sur Redis. L’interface
est une application Next.js séparée qui ne parle qu’à l’API.

## Écarté

- **Des services séparés par domaine.** Ils demandent un réseau, des contrats et un
  déploiement par service : un coût sans contrepartie pour une installation sur une
  machine.
- **Tout dans la requête HTTP, sans file de tâches.** Une lecture par l’IA dure plus
  qu’une requête ne doit durer, et une relève doit tourner sans qu’un écran soit ouvert.

## Ce que cela coûte

- L’isolation entre organisations tient au code (chaque requête filtre sur
  l’organisation), pas à une séparation physique. Des tests la vérifient ; une erreur de
  filtre resterait une fuite.
- Une tâche peut être perdue ou rejouée. Celles qui se rejouent sans dommage (relève,
  exemples, indexation) sont rendues si le worker meurt ; celles qui écrivent à quelqu’un
  ne le sont jamais : mieux vaut un dossier à relancer que deux e-mails à un fournisseur.
- Le serveur et le worker partagent le même code : ils se mettent à jour ensemble.
