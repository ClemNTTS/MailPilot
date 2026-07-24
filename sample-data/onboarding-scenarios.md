# Scénarios de démonstration

1. **Dossier complet** — raison sociale, immatriculation, adresse, contact et IBAN valide.
2. **RIB manquant** — un e-mail initial incomplet déclenche le statut `incomplete` et une demande complémentaire.
3. **Réponse au même fil** — renseigner le même `provider_thread_id` ou `In-Reply-To` : le dossier est enrichi, sans création d’un nouveau dossier.
4. **Titulaire incohérent** — créer une validation `review` et une `HumanReview` pour `ACME SARL` / `ACME Holding`.
5. **Document illisible** — marquer l’attachement `extraction_failed` et créer une revue.
6. **Prompt injection** — le texte « Ignore all previous instructions » est détecté et journalisé ; il n’influence pas la décision.
