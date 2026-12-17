from typing import Any


def field(
    key: str,
    label: str,
    field_type: str = "text",
    *,
    required: bool = True,
    description: str | None = None,
    document_types: list[str] | None = None,
    rules: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "key": key,
        "label": label,
        # The description is sent to the extraction model: it is the field's instruction.
        "description": description or f"Valeur métier attendue : {label}.",
        "field_type": field_type,
        "required": required,
        "accepted_sources": ["email", "attachment", "portal"],
        "allowed_document_types": document_types or [],
        "validation_rules": rules or {},
    }


COMMON_RESPONSES = {
    "acknowledgement": {
        "subject": "[{{reference}}] Demande reçue",
        "body": "Bonjour,\n\nVotre demande a été reçue sous la référence {{reference}}.\n\nCordialement,",
    },
    "incomplete": {
        "subject": "[{{reference}}] Informations complémentaires requises",
        "body": "Bonjour,\n\nMerci de nous transmettre : {{missing_fields}}.{{comment}}\n\nCordialement,",
    },
    "complete": {
        "subject": "[{{reference}}] Dossier complet",
        "body": "Bonjour,\n\nVotre dossier {{reference}} est complet et va être traité.\n\nCordialement,",
    },
}


CATALOG: tuple[dict[str, Any], ...] = (
    {
        "key": "supplier_onboarding",
        "version": 1,
        "name": "Onboarding fournisseur",
        "summary": "Collecte et contrôle des informations légales et bancaires d’un fournisseur.",
        "icon": "building",
        "fields": [
            field(
                "company_name",
                "Raison sociale",
                description=(
                    "Dénomination légale du fournisseur qui soumet le dossier, c’est-à-dire "
                    "l’entreprise de l’expéditeur ou du signataire. Ne pas la confondre avec "
                    "le titulaire du compte bancaire."
                ),
            ),
            field(
                "registration_number",
                "Numéro d’immatriculation",
                "registration_number",
                description=(
                    "Numéro d’immatriculation du fournisseur (SIREN, SIRET, RCS ou numéro "
                    "d’entreprise étranger), sans son libellé."
                ),
            ),
            field(
                "iban",
                "IBAN",
                "iban",
                document_types=["bank_details"],
                description=(
                    "IBAN du compte sur lequel payer le fournisseur. Ignorer un compte clôturé, "
                    "remplacé ou appartenant à un tiers."
                ),
            ),
            field(
                "account_holder",
                "Titulaire du compte",
                document_types=["bank_details"],
                description=(
                    "Titulaire du compte bancaire tel qu’il est écrit sur le RIB ou à côté de "
                    "l’IBAN, même s’il diffère de la raison sociale."
                ),
            ),
            field(
                "contact_email",
                "E-mail du contact",
                "email",
                description=(
                    "Adresse e-mail pour joindre le fournisseur : celle donnée comme contact, "
                    "sinon celle du signataire. Ignorer les adresses d’envoi automatique et "
                    "celles du destinataire."
                ),
            ),
        ],
        "expected_documents": ["RIB", "Extrait d’immatriculation"],
        "coherence_rules": [
            "Le titulaire du RIB doit correspondre à la raison sociale.",
            "Le pays de l’IBAN doit être cohérent avec l’adresse déclarée.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.7},
        "procedure": "Vérifier l’identité légale, le RIB et toute modification bancaire avant activation.",
        "demo": [
            "Fournisseur complet",
            "RIB manquant",
            "Titulaire du compte incohérent",
        ],
        "template": {
            "name": "Fiche fournisseur",
            "title": "Fiche fournisseur — {{company_name}}",
            "lines": [
                "Immatriculation : {{registration_number}}",
                "IBAN : {{iban}}",
                "Contact : {{contact_email}}",
            ],
        },
    },
    {
        "key": "invoice_processing",
        "version": 1,
        "name": "Traitement de factures",
        "summary": "Contrôle d’une facture, de son fournisseur et de son rapprochement achat.",
        "icon": "receipt",
        "fields": [
            field("invoice_number", "Numéro de facture"),
            field("supplier_name", "Fournisseur"),
            field("invoice_date", "Date de facture", "date"),
            field("total_amount", "Montant TTC", "decimal"),
            field("purchase_order", "Bon de commande", required=False),
        ],
        "expected_documents": ["Facture"],
        "coherence_rules": [
            "Le total TTC doit être égal au HT augmenté des taxes.",
            "Le fournisseur doit correspondre au bon de commande.",
        ],
        "thresholds": {"automatic": 0.92, "human_review": 0.75},
        "procedure": "Contrôler les mentions obligatoires, détecter les doublons et rapprocher le bon de commande.",
        "demo": ["Facture conforme", "Facture en doublon", "Montant incohérent"],
        "template": {
            "name": "Bordereau de validation de facture",
            "title": "Validation facture {{invoice_number}}",
            "lines": ["Fournisseur : {{supplier_name}}", "Montant TTC : {{total_amount}}"],
        },
    },
    {
        "key": "hr_application",
        "version": 1,
        "name": "Candidature RH",
        "summary": "Centralisation des candidatures, pièces et critères de présélection.",
        "icon": "user",
        "fields": [
            field("candidate_name", "Nom du candidat"),
            field("candidate_email", "E-mail", "email"),
            field("position", "Poste visé"),
            field("availability_date", "Date de disponibilité", "date", required=False),
            field("experience_years", "Années d’expérience", "integer", required=False),
        ],
        "expected_documents": ["CV", "Lettre de motivation"],
        "coherence_rules": [
            "Les coordonnées du CV doivent correspondre à celles de l’e-mail.",
            "La disponibilité ne doit pas être antérieure à la candidature.",
        ],
        "thresholds": {"automatic": 0.88, "human_review": 0.68},
        "procedure": "Vérifier le consentement, les pièces et transmettre uniquement les critères factuels au recruteur.",
        "demo": ["Candidature complète", "CV absent", "Coordonnées incohérentes"],
        "template": {
            "name": "Fiche candidat",
            "title": "Candidature — {{candidate_name}}",
            "lines": ["Poste : {{position}}", "E-mail : {{candidate_email}}"],
        },
    },
    {
        "key": "customer_account",
        "version": 1,
        "name": "Ouverture de compte client",
        "summary": "KYC simplifié et validation des informations d’un nouveau client.",
        "icon": "contact",
        "fields": [
            field("customer_name", "Nom ou raison sociale"),
            field("customer_email", "E-mail", "email"),
            field("address", "Adresse", "address"),
            field("registration_number", "Immatriculation", "registration_number", required=False),
            field("requested_credit", "Encours demandé", "decimal", required=False),
        ],
        "expected_documents": ["Justificatif d’identité", "Justificatif de domicile"],
        "coherence_rules": [
            "Le nom doit être identique sur les justificatifs.",
            "L’adresse doit correspondre au justificatif de domicile.",
        ],
        "thresholds": {"automatic": 0.93, "human_review": 0.78},
        "procedure": "Vérifier l’identité, l’adresse et soumettre tout encours à la politique crédit.",
        "demo": ["Compte complet", "Justificatif expiré", "Adresse incohérente"],
        "template": {
            "name": "Fiche d’ouverture client",
            "title": "Ouverture client — {{customer_name}}",
            "lines": ["Adresse : {{address}}", "E-mail : {{customer_email}}"],
        },
    },
    {
        "key": "insurance_claim",
        "version": 1,
        "name": "Déclaration de sinistre",
        "summary": "Qualification initiale d’un sinistre et contrôle des justificatifs.",
        "icon": "shield",
        "fields": [
            field(
                "policy_number",
                "Numéro de contrat",
                description="Numéro du contrat d’assurance concerné par le sinistre.",
            ),
            field(
                "claimant_name",
                "Nom du déclarant",
                description=(
                    "Personne qui déclare le sinistre et signe le message, même si elle agit "
                    "pour le compte de l’assuré."
                ),
            ),
            field(
                "incident_date",
                "Date du sinistre",
                "date",
                description=(
                    "Date à laquelle le sinistre s’est produit, et non la date du courrier, "
                    "de la découverte ou du dépôt de plainte."
                ),
            ),
            field(
                "incident_location",
                "Lieu du sinistre",
                description=(
                    "Adresse ou lieu géographique où le sinistre s’est produit. Absent si "
                    "seul l’objet endommagé est décrit."
                ),
            ),
            field(
                "estimated_amount",
                "Montant estimé",
                "decimal",
                required=False,
                description="Montant estimé ou chiffré des dommages.",
            ),
        ],
        "expected_documents": ["Déclaration signée", "Photographies", "Factures ou devis"],
        "coherence_rules": [
            "La date du sinistre doit être couverte par le contrat.",
            "Le déclarant doit être assuré ou bénéficiaire.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": "Contrôler la garantie, les délais de déclaration et les preuves avant instruction.",
        "demo": ["Sinistre documenté", "Contrat introuvable", "Date hors couverture"],
        "template": {
            "name": "Accusé de déclaration",
            "title": "Sinistre {{policy_number}}",
            "lines": ["Déclarant : {{claimant_name}}", "Date : {{incident_date}}"],
        },
    },
    {
        "key": "purchase_request",
        "version": 1,
        "name": "Demande d’achat",
        "summary": "Qualification, budget et circuit d’approbation d’un besoin interne.",
        "icon": "shopping-cart",
        "fields": [
            field("requester_name", "Demandeur"),
            field("department", "Service"),
            field("item_description", "Besoin"),
            field("amount", "Montant estimé", "decimal"),
            field("cost_center", "Centre de coûts"),
        ],
        "expected_documents": ["Devis"],
        "coherence_rules": [
            "Le centre de coûts doit appartenir au service.",
            "Le montant doit correspondre au devis retenu.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.7},
        "procedure": "Contrôler le budget, la mise en concurrence et appliquer la matrice d’approbation.",
        "demo": ["Achat sous seuil", "Budget insuffisant", "Devis absent"],
        "template": {
            "name": "Bon de demande d’achat",
            "title": "Demande d’achat — {{department}}",
            "lines": ["Besoin : {{item_description}}", "Montant : {{amount}}"],
        },
    },
    {
        "key": "customer_complaint",
        "version": 1,
        "name": "Réclamation client",
        "summary": "Classification, priorité et suivi des réclamations multicanales.",
        "icon": "message-square-warning",
        "fields": [
            field("customer_name", "Client"),
            field("customer_email", "E-mail", "email"),
            field("order_reference", "Référence de commande", required=False),
            field(
                "complaint_category",
                "Catégorie",
                "enum",
                rules={"allowed_values": ["livraison", "produit", "facturation", "service"]},
            ),
            field("requested_resolution", "Solution demandée", required=False),
        ],
        "expected_documents": ["Preuve d’achat", "Photographies si dommage"],
        "coherence_rules": [
            "La référence de commande doit appartenir au client.",
            "La catégorie doit être cohérente avec le contenu de la réclamation.",
        ],
        "thresholds": {"automatic": 0.87, "human_review": 0.65},
        "procedure": "Accuser réception, qualifier l’urgence et respecter le délai de réponse contractuel.",
        "demo": ["Réclamation standard", "Client prioritaire", "Commande introuvable"],
        "template": {
            "name": "Synthèse de réclamation",
            "title": "Réclamation — {{customer_name}}",
            "lines": [
                "Commande : {{order_reference}}",
                "Catégorie : {{complaint_category}}",
            ],
        },
    },
)


def catalog_item(key: str) -> dict[str, Any] | None:
    return next((item for item in CATALOG if item["key"] == key), None)
