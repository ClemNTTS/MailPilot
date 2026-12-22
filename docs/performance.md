# Tenue en volume

Ce que MailPilot répond quand la base grossit, mesuré et non estimé.

## Le chiffre

50 000 dossiers dans une organisation, avec ce qu’un vrai dossier laisse derrière lui :
un traitement de quatorze étapes (700 000 étapes), une pièce jointe, deux lignes de
journal (100 000), une décision à prendre pour un dossier sur dix (5 000), un incident
pour un sur cinquante (1 000).

| Écran | Avant | Après | Réponse avant → après |
|---|---:|---:|---:|
| Tableau de bord | 21 201 ms | 776 ms | 2 247 ko → 1 ko |
| Incidents ouverts | 14 115 ms | 15 ms | 17 ko |
| Décisions à prendre | 1 640 ms | 47 ms | 11 ko |
| Dossiers, recherche | 192 ms | 179 ms | 1 ko |
| Dossiers, dernière page | 71 ms | 53 ms | 16 ko |
| Journal d’activité | 59 ms | 18 ms | 22 ko |
| À traiter : compteurs | 43 ms | 26 ms | moins de 1 ko |
| Dossiers, page 1 | 28 ms | 38 ms | 16 ko |

Médiane de cinq appels par route, serveur et PostgreSQL 16 dans Docker sur un poste de
développement, sans cache applicatif, base chaude. « Avant » est le code qui précède ce changement,
« après » la même base une fois la migration `0047` appliquée. Ce sont des temps de
serveur pour un utilisateur : ni le réseau, ni le rendu du navigateur, ni des appels
simultanés ne sont mesurés. Les écarts de quelques millisecondes entre deux lignes
(page 1 des dossiers) sont du bruit de mesure.

## Ce qui a changé

Avant, trois écrans chargeaient toute la table en mémoire pour n’en montrer qu’une
page ou qu’un total :

- **Tableau de bord** : chaque dossier, étape, pièce jointe et décision de
  l’organisation était lu puis compté en Python. Chaque bloc est maintenant une requête
  d’agrégat. La réponse ne porte plus le coût de l’IA dossier par dossier
  (`ai.cost_by_case`, un dictionnaire de 50 000 entrées que personne ne lisait) ; le
  coût par type de dossier reste.
- **Incidents** : filtre, recherche, tri et découpage en pages se faisaient en Python
  sur tous les incidents, puis chaque incident de la page relisait son dossier, ses
  commentaires et son historique. La base filtre, trie et coupe ; la page se complète en
  trois requêtes, quel que soit son contenu.
- **Décisions à prendre** : même cause, plus une requête par décision pour ses
  contrôles. Une requête pour la page, une pour ses contrôles.

Les autres listes (journal, utilisateurs, boîtes, procédures, modèles, bac à sable,
historique d’un traitement) sont comptées et coupées par la base. Le journal n’est plus
tronqué à ses mille dernières lignes. Deux listes de réglages restent découpées en
mémoire, parce qu’elles ne grandissent pas avec le courrier : les types de dossier et le
catalogue.

Six index accompagnent ces requêtes (migration `0047_list_indexes`).

## Ce qui reste lent, et pourquoi

Le tableau de bord met encore trois quarts de seconde : les jetons et la durée de chaque
étape sont rangés dans une colonne JSON, que PostgreSQL doit relire pour 700 000 lignes.
Les sortir en colonnes, ou tenir un total à jour à chaque étape, le ramènerait sous les
cent millisecondes. Non fait : aucune installation connue n’approche ce volume.

La recherche dans les dossiers (179 ms) parcourt la table : elle cherche un mot au
milieu d’un texte, ce qu’un index ordinaire ne sert pas.

## Refaire la mesure

Sur une base PostgreSQL jetable, jamais sur une vraie :

```bash
cd backend
DATABASE_URL=postgresql+psycopg://… uv run python scripts/bench_lists.py --cases 50000
```

Le script crée l’organisation et ses 50 000 dossiers en une minute environ, puis
affiche le tableau. `--user IDENTIFIANT` remesure un jeu déjà créé.
