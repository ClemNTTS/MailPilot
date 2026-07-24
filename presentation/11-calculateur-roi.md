# Calculateur ROI — hypothèses à valider

Ce modèle sert à cadrer un pilote. Il ne constitue pas une promesse de résultat.

## Variables

| Variable | Symbole | Exemple illustratif |
|---|---:|---:|
| Dossiers par mois | D | 1 000 |
| Minutes manuelles par dossier | M | 18 |
| Coût chargé horaire | C | 38 € |
| Part automatisable | A | 55 % |
| Coût annuel plateforme + exploitation | P | 48 000 € |
| Coût initial de mise en œuvre | I | 30 000 € |

## Formules

- Coût manuel annuel actuel = `D × 12 × M / 60 × C`
- Économie brute annuelle = `coût manuel annuel × A`
- Gain net année 1 = `économie brute – P – I`
- Gain net récurrent = `économie brute – P`
- Délai de retour en mois = `(P + I) / économie brute × 12`

## Exemple illustratif

- Coût manuel annuel : `1 000 × 12 × 18 / 60 × 38 = 136 800 €`
- Économie brute à 55 % : `75 240 €`
- Gain net année 1 : `-2 760 €`
- Gain net récurrent : `27 240 €`
- Retour : environ `12,4 mois`

## Valeur non financière à mesurer

- Délai médian de traitement.
- Taux de dossiers complets au premier contact.
- Nombre de relances.
- Taux de correction humaine.
- Incidents ou anomalies détectés.
- Temps nécessaire pour préparer un audit.
- Satisfaction des opérateurs et fournisseurs.

## Protocole de mesure

1. Mesurer deux semaines de référence.
2. Classer les dossiers par complexité.
3. Définir les tâches réellement automatisables.
4. Exécuter le pilote sur un périmètre contrôlé.
5. Comparer temps, qualité et exceptions.
6. Décider du déploiement avec des données observées.
