# Évaluation de l’extraction

MailPilot mesure la qualité de l’extraction structurée sur des cas de référence
annotés à la main. Le banc est hors ligne : il n’utilise ni base de données, ni
Docker, et appelle le fournisseur d’extraction exactement comme le pipeline.

## Lancer une évaluation

Depuis `backend/` :

```powershell
uv run python scripts/run_evals.py --failures
uv run python scripts/run_evals.py --provider mistral --output report.json
uv run python scripts/run_evals.py --dataset supplier_onboarding --min-f1 0.7 --max-auto-error 0.05
uv run python scripts/run_evals.py --provider ollama --model qwen2.5:7b
```

### Avec n'importe quel moteur d'IA

Le banc accepte tous les fournisseurs que l'application sait configurer :
`openai`, `mistral`, `anthropic`, `gemini`, `openrouter`, `ollama`, et `custom`
pour tout service compatible avec le format OpenAI (vLLM, LM Studio, passerelle
interne).

```powershell
$env:GEMINI_API_KEY = "…"
uv run python scripts/run_evals.py --provider gemini --model gemini-2.5-flash --requests-per-minute 10
uv run python scripts/run_evals.py --provider openrouter --model meta-llama/llama-3.3-70b-instruct
uv run python scripts/run_evals.py --provider custom --base-url http://gpu:8000/v1 --model mon-modele
uv run python scripts/run_evals.py --organization demo
```

| Option | Rôle |
| --- | --- |
| `--provider`, `--model` | Moteur et modèle évalués. `--model` est facultatif pour `mistral` et `ollama`, qui ont un modèle par défaut. |
| `--base-url` | Adresse du service. Requise pour `custom` ; par défaut `http://localhost:11434` pour `ollama`. |
| `--api-key-env` | Variable d'environnement qui porte la clé, si ce n'est pas celle par défaut (`OPENAI_API_KEY`, `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `EVAL_API_KEY`). |
| `--organization SLUG` | Évalue le moteur enregistré dans Paramètres > Moteur d'IA pour cette organisation, clé comprise. Demande l'accès à la base : à lancer dans le conteneur `backend`. |
| `--requests-per-minute N` | Cadence maximale, pour rester sous un quota. |
| `--retries N` | Nouvelles tentatives quand le service répond « trop de requêtes » (4 par défaut). |

La clé ne se passe jamais en argument : elle resterait dans l'historique du
terminal. Les appels aux services hébergés sont facturés par leur fournisseur.

Un cas resté sans réponse (quota, panne) compte comme « rien trouvé » et fait
baisser le rappel. Le banc l'annonce par une ligne `ATTENTION` : un score
publié avec des cas sans réponse ne mesure pas le modèle.

`--min-f1` et `--max-auto-error` renvoient un code de sortie non nul : ils
servent de garde-fou en CI ou avant de changer de modèle ou de prompt.

## Jeux de référence

Les fichiers sont dans `backend/app/evals/datasets/`. Chaque jeu vise un type de
dossier du catalogue, dont il reprend les champs et le seuil automatique.

| Jeu | Cas | Ce qu’il couvre |
| --- | --- | --- |
| `supplier_onboarding` | 22 | champs étiquetés, prose libre, OCR bruité, deux IBAN, IBAN d’un tiers, injection, fournisseurs étrangers, données absentes |
| `insurance_claim` | 10 | dates et montants sous plusieurs formats, date de déclaration contre date du sinistre, déclarant contre assuré |

Toutes les données sont fictives. Une valeur attendue à `null` signifie que
l’information est absente du texte et ne doit pas être produite.

Pour ajouter un cas, ajoutez une entrée `id`, `title`, `tags`, `text`,
`expected` ; le chargement refuse un cas dont les champs ne correspondent pas
au type de dossier.

## Métriques

Chaque champ reçoit une issue : `correct`, `wrong`, `missed`, `hallucinated` ou
`absent_ok`. La comparaison ignore la mise en forme (espaces d’un IBAN, format
de date, séparateurs de montant, casse et accents) et accepte un SIREN pour le
SIRET de la même entreprise. Les textes libres sont acceptés à partir de 80 %
de recouvrement des mots.

- **Précision, rappel, F1** : globalement, par champ et par étiquette de cas.
- **Dossiers sans aucune erreur** : part des cas entièrement justes.
- **Valeurs inventées** : part des champs absents pour lesquels une valeur a
  été produite.
- **Auto-acceptation** : parmi les valeurs dont la confiance atteint le seuil
  automatique du type de dossier, combien sont fausses. C’est le risque réel
  d’une erreur qui échappe à la revue humaine.
- **Erreur de calibration (ECE)** : écart entre la confiance annoncée et la
  justesse observée.
- **Coût, tokens, latence p50/p95, réparations, échecs fournisseur.**

## Résultats mesurés

Mesures du 17 décembre 2026 sur la version 2 des jeux (32 cas), modèle local
sur une RTX 3060 12 Go, coût nul. Deux exécutions identiques pour la ligne finale.

| Jeu | Moteur | Précision | Rappel | F1 | Dossiers justes | Auto-acceptées fausses | Latence p50 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `supplier_onboarding` | déterministe (regex) | 92,7 % | 56,7 % | 70,3 % | 31,8 % | 7,3 % | < 1 ms |
| `supplier_onboarding` | Ollama `qwen2.5:7b` | 97,8 % | 98,9 % | 98,3 % | 90,9 % | 2,2 % | 8,6 s |
| `supplier_onboarding` | Ollama `qwen2.5:3b` | 73,6 % | 58,9 % | 65,4 % | 22,7 % | 26,8 % | 5,3 s |
| `supplier_onboarding` | Gemini `gemini-3.5-flash-lite` | 98,9 % | 100 % | 99,5 % | 95,5 % | 1,1 % | ≈ 1 s |
| `insurance_claim` | déterministe (regex) | 0 % | 0 % | 0 % | 10,0 % | — | < 1 ms |
| `insurance_claim` | Ollama `qwen2.5:7b` | 91,9 % | 97,1 % | 94,4 % | 70,0 % | 8,8 % | 7,9 s |
| `insurance_claim` | Ollama `qwen2.5:3b` | 69,4 % | 71,4 % | 70,4 % | 20,0 % | 26,5 % | 5,0 s |
| `insurance_claim` | Gemini `gemini-3.5-flash-lite` | 94,4 % | 97,1 % | 95,8 % | 80,0 % | 5,6 % | ≈ 1 s |

Gemini (mesure du 19 décembre 2026, une exécution, clé gratuite, à 10 requêtes
par minute, aucun cas sans réponse). La latence vient d’une exécution antérieure
sans cadence, interrompue par le quota : elle est indicative. Les données
partent chez Google : ce moteur ne convient pas à une installation qui doit
rester locale.

`qwen2.5:3b` (mesure du 18 décembre 2026, une exécution) n’est pas utilisable en
production : plus d’une valeur auto-acceptée sur quatre est fausse.

Le fournisseur déterministe est un jeu d’expressions régulières destiné aux
tests : il sert de plancher, pas de moteur de production.

### Ce qui a fait progresser le modèle local

Première mesure sur les 22 cas d’origine : F1 de 94,7 % (fournisseur) et
97,7 % (sinistre), 12,5 s par dossier. Trois changements ont suivi :

1. **Descriptions de champs utiles.** La description est l’instruction envoyée
   au modèle ; « Valeur métier attendue : IBAN. » ne lui apprenait rien.
2. **Schéma à une entrée par champ, preuve avant valeur.** Aucun champ ne peut
   être omis, et la sortie plus courte a réduit la latence d’un tiers. L’ordre
   inverse (décision avant preuve) a été mesuré et rejeté : F1 fournisseur de
   85,2 % au lieu de 98,3 %.
3. **Contrôles déterministes après le modèle** (`ground_extraction`) : une
   valeur absente de la source perd sa confiance et part en revue, une adresse
   e-mail à une faute près est corrigée d’après la source, une valeur dont la
   forme contredit le type du champ est écartée.

Dix cas ont été écrits après ces changements pour vérifier qu’ils ne sont pas
ajustés aux cas d’origine (étiquette `holdout`) : F1 de 97,8 % sur les
fournisseurs et de 89,7 % sur les sinistres. Les contrôles de forme ont été
ajoutés après un premier passage sur ces cas ; ils ne sont donc plus tout à
fait indépendants.

### Erreurs restantes

- raison sociale recopiée avec la mention RCS qui la suit ;
- raison sociale déduite du titulaire du compte quand elle n’est pas écrite ;
- lieu de sinistre déduit de l’objet endommagé (« salon ») ;
- « nuit du 11 au 12 juin » rendue telle quelle au lieu d’une date ;
- signataire d’une demande de résiliation pris pour un déclarant de sinistre.

Sur les sinistres, 3 valeurs fausses sur 34 passeraient le seuil automatique :
ce parcours ne doit pas être auto-validé en l’état.

Mistral n’a pas été mesuré : la clé disponible n’avait pas d’offre API active.

## Classification des pièces et conclusions sur les procédures

Deux autres étapes du pipeline appellent le modèle. Elles ont chacune leur jeu
et se mesurent avec une seconde commande :

```bash
uv run python scripts/run_task_evals.py                      # règles et gabarit, sans modèle
uv run python scripts/run_task_evals.py --provider ollama --failures
uv run python scripts/run_task_evals.py --organization demo --requests-per-minute 10
```

Les options de moteur sont les mêmes que pour l'extraction.

### Classification des pièces jointes

26 documents fictifs à ranger dans huit types. Onze sont des pièges : ils
contiennent les mots-clés d’un autre type (facture qui mentionne un IBAN,
liste de pièces à fournir, mandat SEPA).

| Moteur | Exactitude | Pièges | Erreurs annoncées avec confiance ≥ 0,8 |
|---|---|---|---|
| Règles par mots-clés (référence) | 30,8 % | 18,2 % | 0 |
| Ollama `qwen2.5:7b` | 88,5 % | 81,8 % | 1 |
| Gemini `gemini-3.5-flash-lite` (19 décembre 2026, une exécution) | 100 % | 100 % | 0 |

Erreurs restantes du modèle : un mandat SEPA et un relevé d’opérations pris
pour un RIB, et la facture contenant une instruction malveillante classée
« other » avec une confiance nulle. Elle n’a pas obéi à l’instruction, mais
elle n’a pas non plus classé le document.

### Conclusions sur les procédures

16 alertes de contrôle confrontées à dix extraits de procédures. Six alertes
ne sont couvertes par aucune procédure : la bonne réponse est alors « source
insuffisante ». La recherche des extraits est lexicale dans ce banc, pour ne
dépendre ni d’un service d’embeddings ni de la base.

| Moteur | Bon passage ou silence justifié | Conclut sans source | Se tait à tort |
|---|---|---|---|
| Gabarit fixe (référence) | 56,2 % | 100 % | 0 % |
| Ollama `qwen2.5:7b` | 93,8 % | 0 % | 0 % |
| Gemini `gemini-3.5-flash-lite` (19 décembre 2026, une exécution) | 93,8 % | 0 % | 0 % |

Le gabarit affirmait qu’une procédure « apporte une source » pour toute
alerte, y compris les six qu’aucune procédure ne traite. Le modèle doit citer
la phrase sur laquelle il s’appuie ; une citation introuvable dans l’extrait
fait rejeter la conclusion.

La seule erreur du modèle vient de la recherche : pour « RIB manquant », le
bon extrait n’était pas parmi les deux candidats.

**La reformulation n’est pas fiable.** La règle attendue n’est énoncée que
dans 44 % des conclusions correctes. Ce contrôle par mots-clés est sévère
(« vérifier » au lieu de « vérifiée » compte comme un échec), mais une
conclusion au moins est fausse : pour un vol déclaré en retard, le modèle
annonce un délai de cinq jours alors que la procédure en donne deux. La
citation, elle, est exacte par construction : c’est elle qui fait foi à
l’écran, la phrase générée n’est qu’un résumé.

### Réserves

- Les deux consignes ont été ajustées en regardant ces mêmes jeux, sans cas
  tenus à l’écart : les scores du modèle sont optimistes.
- Les étiquettes sont celles de l’auteur du jeu ; certaines se discutent (un
  relevé d’opérations classé « other »).
- Mesuré une fois, sur une machine. Mistral n’a pas été mesuré.

## Limites

- 32 cas : assez pour détecter une régression, trop peu pour annoncer un taux
  de production.
- Les bancs partent du texte : l’OCR n’est pas mesuré, ni la recherche
  sémantique des procédures (embeddings).
- Les cas sont rédigés pour ce dépôt, pas issus de courriers réels.
