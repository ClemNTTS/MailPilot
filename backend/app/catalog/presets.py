"""Catalogue of ready-made case types.

Versioning: ``version`` is stored on the installed case type (``catalog_version``). The
catalogue router compares both and reports ``update_available``; the update creates a new
draft version of the installed family and never touches a published one. Bump ``version``
whenever the content of a preset changes, and never change its ``key``.

Field descriptions are sent to the extraction model, which copies values verbatim from the
source and deduces nothing. Hence no ``enum`` or ``boolean`` field here: a category the
sender never writes literally could not be extracted.
"""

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


def responses(received: str, complete: str) -> dict[str, dict[str, str]]:
    """Replies worded for one process; the request for missing items stays common."""
    return {
        "acknowledgement": {
            "subject": "[{{reference}}] Demande reçue",
            "body": (
                f"Bonjour,\n\n{received} Elle est enregistrée sous la référence "
                "{{reference}}, à rappeler dans vos échanges.\n\nCordialement,"
            ),
        },
        "complete": {
            "subject": "[{{reference}}] Dossier complet",
            "body": f"Bonjour,\n\n{complete}\n\nCordialement,",
        },
    }


COMMON_RESPONSES = {
    "acknowledgement": {
        "subject": "[{{reference}}] Demande reçue",
        "body": (
            "Bonjour,\n\nVotre demande a bien été reçue. Elle est enregistrée sous la référence "
            "{{reference}}, à rappeler dans vos échanges.\n\nCordialement,"
        ),
    },
    "incomplete": {
        "subject": "[{{reference}}] Informations complémentaires requises",
        "body": (
            "Bonjour,\n\nPour traiter votre demande, il nous manque : {{missing_fields}}."
            "{{comment}}\n\nMerci de répondre directement à ce message en joignant les éléments "
            "demandés.\n\nCordialement,"
        ),
    },
    "complete": {
        "subject": "[{{reference}}] Dossier complet",
        "body": (
            "Bonjour,\n\nVotre dossier {{reference}} est complet et va être traité."
            "\n\nCordialement,"
        ),
    },
}

AMOUNT_HINT = "Recopier le nombre seul, sans la devise."
REGISTRATION_PROOF = "Extrait Kbis ou avis de situation SIRENE de moins de 3 mois"


CATALOG: tuple[dict[str, Any], ...] = (
    # ------------------------------------------------------------------ achats, comptabilité
    {
        # Field keys are frozen: the demo and the evaluation dataset rely on them.
        "key": "supplier_onboarding",
        "version": 2,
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
        "expected_documents": [
            "RIB au nom du fournisseur",
            REGISTRATION_PROOF,
            "Attestation de vigilance URSSAF (prestations d’au moins 5 000 € HT)",
        ],
        "coherence_rules": [
            "Le titulaire du RIB doit correspondre à la raison sociale.",
            "Le numéro d’immatriculation doit être celui de la raison sociale déclarée.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.7},
        "procedure": (
            "Vérifier l’identité légale du fournisseur sur son justificatif d’immatriculation, "
            "puis le RIB. Un RIB au nom d’un tiers (affacturage, maison mère) ou toute "
            "modification bancaire se confirme par un contre-appel à un numéro déjà connu, "
            "jamais à celui indiqué dans le message. Activer le fournisseur seulement ensuite."
        ),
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
                "Titulaire du compte : {{account_holder}}",
                "Contact : {{contact_email}}",
            ],
        },
        "responses": responses(
            "Votre dossier fournisseur a bien été reçu.",
            "Votre dossier fournisseur {{reference}} est complet. Nous vérifions vos "
            "informations avant d’activer votre référencement.",
        ),
    },
    {
        "key": "invoice_processing",
        "version": 2,
        "name": "Traitement de factures",
        "summary": "Saisie et contrôle d’une facture fournisseur avant mise en paiement.",
        "icon": "receipt",
        "fields": [
            field(
                "invoice_number",
                "Numéro de facture",
                document_types=["invoice"],
                description=(
                    "Numéro de la facture attribué par le fournisseur. Ne pas le confondre avec "
                    "le numéro de commande, de client ou de devis."
                ),
            ),
            field(
                "supplier_name",
                "Fournisseur",
                description=(
                    "Raison sociale de l’entreprise qui émet la facture (le vendeur), et non "
                    "celle du client facturé."
                ),
            ),
            field(
                "supplier_registration",
                "SIREN, SIRET ou TVA du fournisseur",
                "registration_number",
                required=False,
                description=(
                    "Numéro SIREN, SIRET ou numéro de TVA intracommunautaire de l’émetteur de la "
                    "facture, sans son libellé. Ignorer les numéros du client facturé."
                ),
            ),
            field(
                "invoice_date",
                "Date de facture",
                "date",
                description="Date d’émission de la facture, et non la date d’échéance ou de livraison.",
            ),
            field(
                "due_date",
                "Date d’échéance",
                "date",
                required=False,
                description="Date limite de paiement indiquée sur la facture.",
                rules={
                    "cross_checks": [
                        {"with": "invoice_date", "operator": "date_after", "on_failure": "warning"}
                    ]
                },
            ),
            field(
                "amount_excl_tax",
                "Montant HT",
                "decimal",
                required=False,
                description=f"Total hors taxes de la facture. {AMOUNT_HINT}",
            ),
            field(
                "vat_amount",
                "Montant de TVA",
                "decimal",
                required=False,
                description=f"Total de la TVA facturée, tous taux confondus. {AMOUNT_HINT}",
            ),
            field(
                "total_amount",
                "Montant TTC",
                "decimal",
                description=(
                    "Total toutes taxes comprises ou net à payer, et non un sous-total ou un "
                    f"acompte. {AMOUNT_HINT}"
                ),
            ),
            field(
                "purchase_order",
                "Bon de commande",
                required=False,
                description=(
                    "Numéro de bon de commande ou référence d’achat du client rappelé sur la facture."
                ),
            ),
            field(
                "iban",
                "IBAN de paiement",
                "iban",
                required=False,
                document_types=["invoice", "bank_details"],
                description=(
                    "IBAN sur lequel le fournisseur demande à être payé, tel qu’il figure sur la "
                    "facture ou le RIB joint."
                ),
            ),
        ],
        "expected_documents": ["Facture", "Bon de commande ou bon de livraison (si disponible)"],
        "coherence_rules": [
            "Le total TTC doit être égal au HT augmenté de la TVA.",
            "L’échéance doit être postérieure à la date de facture.",
            "L’IBAN doit être celui déjà enregistré pour ce fournisseur.",
            "Le fournisseur et le montant doivent correspondre au bon de commande.",
        ],
        "thresholds": {"automatic": 0.92, "human_review": 0.75},
        "procedure": (
            "Contrôler les mentions obligatoires (numéro, date, identité et numéro de TVA du "
            "vendeur, montants HT, TVA et TTC), écarter les doublons sur le couple fournisseur et "
            "numéro de facture, puis rapprocher la commande et la réception. Un IBAN différent de "
            "celui du référentiel fournisseur bloque le paiement jusqu’à vérification."
        ),
        "demo": ["Facture conforme", "Facture en doublon", "IBAN différent du référentiel"],
        "template": {
            "name": "Bordereau de validation de facture",
            "title": "Validation de la facture {{invoice_number}}",
            "lines": [
                "Fournisseur : {{supplier_name}} ({{supplier_registration}})",
                "Date de facture : {{invoice_date}} — échéance : {{due_date}}",
                "Montant HT : {{amount_excl_tax}} — TVA : {{vat_amount}} — TTC : {{total_amount}}",
                "Bon de commande : {{purchase_order}}",
                "IBAN de paiement : {{iban}}",
                "Bon à payer (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre facture a bien été reçue.",
            "Votre facture enregistrée sous la référence {{reference}} est complète et "
            "transmise pour validation avant mise en paiement.",
        ),
    },
    {
        "key": "purchase_request",
        "version": 2,
        "name": "Demande d’achat",
        "summary": "Qualification d’un besoin interne avant approbation et commande.",
        "icon": "shopping-cart",
        "fields": [
            field(
                "requester_name",
                "Demandeur",
                description="Nom de la personne qui exprime le besoin d’achat.",
            ),
            field(
                "department",
                "Service",
                description="Service, direction ou entité pour lequel l’achat est demandé.",
            ),
            field(
                "item_description",
                "Besoin",
                "long_text",
                description=(
                    "Désignation du bien ou de la prestation à acheter, avec la quantité si elle "
                    "est précisée."
                ),
            ),
            field(
                "amount",
                "Montant estimé HT",
                "decimal",
                description=(
                    "Montant hors taxes de l’achat, tel qu’annoncé par le demandeur ou sur le "
                    f"devis retenu. {AMOUNT_HINT}"
                ),
            ),
            field(
                "cost_center",
                "Centre de coûts",
                description="Centre de coûts, ligne budgétaire ou code analytique à imputer.",
            ),
            field(
                "supplier_name",
                "Fournisseur pressenti",
                required=False,
                description="Raison sociale du fournisseur proposé ou émetteur du devis joint.",
            ),
            field(
                "needed_by_date",
                "Date de besoin",
                "date",
                required=False,
                description="Date à laquelle le bien ou la prestation doit être disponible.",
            ),
        ],
        "expected_documents": ["Devis du fournisseur pressenti"],
        "coherence_rules": [
            "Le centre de coûts doit appartenir au service demandeur.",
            "Le montant doit correspondre au devis retenu.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.7},
        "procedure": (
            "Vérifier la disponibilité budgétaire sur le centre de coûts, le respect des seuils "
            "de mise en concurrence et l’existence du fournisseur au référentiel, puis appliquer "
            "la matrice d’approbation selon le montant."
        ),
        "demo": ["Achat sous seuil", "Budget insuffisant", "Devis absent"],
        "template": {
            "name": "Bon de demande d’achat",
            "title": "Demande d’achat — {{department}}",
            "lines": [
                "Demandeur : {{requester_name}}",
                "Besoin : {{item_description}}",
                "Montant estimé HT : {{amount}}",
                "Centre de coûts : {{cost_center}}",
                "Fournisseur pressenti : {{supplier_name}}",
                "Date de besoin : {{needed_by_date}}",
                "Approbation (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre demande d’achat a bien été reçue.",
            "Votre demande d’achat {{reference}} est complète et part en approbation.",
        ),
    },
    {
        "key": "expense_report",
        "version": 1,
        "name": "Note de frais",
        "summary": "Remboursement d’une dépense professionnelle avancée par un collaborateur.",
        "icon": "wallet",
        "fields": [
            field(
                "employee_name",
                "Collaborateur",
                description="Nom du collaborateur qui demande le remboursement.",
            ),
            field(
                "expense_date",
                "Date de la dépense",
                "date",
                description=(
                    "Date de la dépense indiquée sur le justificatif, et non la date d’envoi de "
                    "la demande."
                ),
            ),
            field(
                "expense_category",
                "Nature de la dépense",
                description=(
                    "Nature de la dépense telle qu’elle est écrite : repas, hôtel, train, taxi, "
                    "péage, carburant, fournitures…"
                ),
            ),
            field(
                "total_amount",
                "Montant TTC",
                "decimal",
                description=f"Montant total payé, toutes taxes comprises. {AMOUNT_HINT}",
            ),
            field(
                "business_purpose",
                "Motif professionnel",
                description=(
                    "Raison professionnelle de la dépense : client rencontré, mission, "
                    "déplacement ou événement concerné."
                ),
            ),
            field(
                "merchant_name",
                "Commerçant",
                required=False,
                description="Nom de l’établissement qui a émis le justificatif.",
            ),
            field(
                "vat_amount",
                "Montant de TVA",
                "decimal",
                required=False,
                description=f"Montant de TVA indiqué sur le justificatif. {AMOUNT_HINT}",
            ),
            field(
                "cost_center",
                "Centre de coûts",
                required=False,
                description="Centre de coûts, mission ou code projet à imputer.",
            ),
        ],
        "expected_documents": ["Justificatif de la dépense (ticket, reçu ou facture)"],
        "coherence_rules": [
            "Le montant demandé doit être celui du justificatif.",
            "La dépense doit respecter les plafonds de la politique de frais.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": (
            "Vérifier que chaque dépense a son justificatif lisible, qu’elle est professionnelle "
            "et dans les plafonds de la politique de frais, et qu’elle n’a pas déjà été "
            "remboursée. La TVA ne se récupère que sur une facture conforme."
        ),
        "demo": ["Repas client justifié", "Justificatif manquant", "Dépense hors plafond"],
        "template": {
            "name": "Fiche de remboursement de frais",
            "title": "Note de frais — {{employee_name}}",
            "lines": [
                "Date de la dépense : {{expense_date}}",
                "Nature : {{expense_category}} — commerçant : {{merchant_name}}",
                "Motif professionnel : {{business_purpose}}",
                "Montant TTC : {{total_amount}} — dont TVA : {{vat_amount}}",
                "Centre de coûts : {{cost_center}}",
                "Validation du responsable (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre note de frais a bien été reçue.",
            "Votre note de frais {{reference}} est complète et transmise pour validation.",
        ),
    },
    # ------------------------------------------------------------------------ relation client
    {
        "key": "customer_account",
        "version": 2,
        "name": "Ouverture de compte client",
        "summary": (
            "Création d’un compte client professionnel : identité légale, facturation et "
            "encours demandé."
        ),
        "icon": "contact",
        "fields": [
            field(
                "customer_name",
                "Raison sociale",
                description=(
                    "Dénomination légale de l’entreprise qui demande l’ouverture du compte, ou "
                    "nom et prénom s’il s’agit d’un entrepreneur individuel."
                ),
            ),
            field(
                "registration_number",
                "SIREN ou SIRET",
                "registration_number",
                description=(
                    "Numéro SIREN ou SIRET du client (ou numéro d’entreprise étranger), sans son "
                    "libellé."
                ),
            ),
            field(
                "address",
                "Adresse de facturation",
                "address",
                description=(
                    "Adresse postale complète à laquelle facturer le client ; à défaut, celle de "
                    "son siège."
                ),
            ),
            field(
                "customer_email",
                "E-mail du contact",
                "email",
                description=(
                    "Adresse e-mail du contact du client pour la facturation ou la comptabilité. "
                    "Ignorer les adresses du destinataire."
                ),
            ),
            field(
                "vat_number",
                "Numéro de TVA intracommunautaire",
                "registration_number",
                required=False,
                description="Numéro de TVA intracommunautaire du client, sans son libellé.",
            ),
            field(
                "contact_name",
                "Nom du contact",
                required=False,
                description="Nom de l’interlocuteur chez le client.",
            ),
            field(
                "contact_phone",
                "Téléphone",
                "phone",
                required=False,
                description="Numéro de téléphone du contact chez le client.",
            ),
            field(
                "requested_credit",
                "Encours demandé",
                "decimal",
                required=False,
                description=(
                    "Montant de l’encours ou de la limite de crédit que le client demande. "
                    f"{AMOUNT_HINT}"
                ),
            ),
        ],
        "expected_documents": [REGISTRATION_PROOF, "Fiche d’ouverture de compte complétée"],
        "coherence_rules": [
            "La raison sociale et l’adresse doivent être celles du justificatif d’immatriculation.",
            "Le numéro de TVA doit correspondre au SIREN déclaré.",
        ],
        "thresholds": {"automatic": 0.93, "human_review": 0.78},
        "procedure": (
            "Vérifier l’existence légale du client sur son justificatif d’immatriculation, "
            "l’absence de procédure collective, puis soumettre tout encours demandé à la "
            "politique de crédit avant de créer le compte."
        ),
        "demo": ["Compte complet", "Immatriculation erronée", "Encours à arbitrer"],
        "template": {
            "name": "Fiche d’ouverture client",
            "title": "Ouverture de compte client — {{customer_name}}",
            "lines": [
                "SIREN ou SIRET : {{registration_number}} — TVA : {{vat_number}}",
                "Adresse de facturation : {{address}}",
                "Contact : {{contact_name}} — {{customer_email}} — {{contact_phone}}",
                "Encours demandé : {{requested_credit}}",
                "Décision crédit (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre demande d’ouverture de compte a bien été reçue.",
            "Votre demande d’ouverture de compte {{reference}} est complète. Nous vous "
            "confirmerons la création du compte après vérification.",
        ),
    },
    {
        "key": "customer_complaint",
        "version": 2,
        "name": "Réclamation client",
        "summary": "Enregistrement, qualification et suivi d’une réclamation écrite.",
        "icon": "message-square-warning",
        "fields": [
            field(
                "customer_name",
                "Client",
                description=(
                    "Nom de la personne ou de l’entreprise qui réclame, et non celui d’un "
                    "conseiller ou du destinataire."
                ),
            ),
            field(
                "customer_email",
                "E-mail",
                "email",
                description=(
                    "Adresse e-mail à laquelle répondre au client. Ignorer les adresses d’envoi "
                    "automatique et celles du destinataire."
                ),
            ),
            field(
                "complaint_category",
                "Objet de la réclamation",
                description=(
                    "Sujet du mécontentement tel que le client le formule, en quelques mots : "
                    "prélèvement, refus d’indemnisation, délai de traitement, frais, livraison, "
                    "facturation, qualité du service…"
                ),
            ),
            field(
                "order_reference",
                "Référence du contrat, du compte ou de la commande",
                required=False,
                description=(
                    "Référence qui identifie ce sur quoi porte la réclamation : numéro de "
                    "contrat, de compte, de dossier, de sinistre ou de commande."
                ),
            ),
            field(
                "requested_resolution",
                "Solution demandée",
                required=False,
                description=(
                    "Ce que le client demande explicitement : remboursement, geste commercial, "
                    "réexamen du dossier, correction, résiliation…"
                ),
            ),
            field(
                "disputed_amount",
                "Montant contesté",
                "decimal",
                required=False,
                description=f"Montant que le client conteste ou réclame. {AMOUNT_HINT}",
            ),
            field(
                "contact_phone",
                "Téléphone",
                "phone",
                required=False,
                description="Numéro de téléphone auquel le client souhaite être rappelé.",
            ),
        ],
        "expected_documents": [
            "Justificatifs à l’appui (courrier, relevé, facture, photographies)",
        ],
        "coherence_rules": [
            "La référence doit appartenir au client qui réclame.",
            "Une demande répétée du même client se rattache à la réclamation déjà ouverte.",
        ],
        "thresholds": {"automatic": 0.87, "human_review": 0.65},
        "procedure": (
            "Enregistrer toute expression écrite de mécontentement, même sans le mot "
            "« réclamation ». Accuser réception, qualifier l’objet et l’urgence, puis répondre "
            "par écrit dans le délai applicable. En banque et en assurance : accusé de réception "
            "sous dix jours ouvrables et réponse sous deux mois, avec mention du médiateur en cas "
            "de refus (recommandation ACPR 2022-R-01). Les réclamations sur un service de "
            "paiement suivent un délai plus court : le vérifier avant de répondre."
        ),
        "demo": ["Réclamation standard", "Relance d’une réclamation ouverte", "Référence absente"],
        "template": {
            "name": "Synthèse de réclamation",
            "title": "Réclamation — {{customer_name}}",
            "lines": [
                "Référence concernée : {{order_reference}}",
                "Objet : {{complaint_category}}",
                "Solution demandée : {{requested_resolution}}",
                "Montant contesté : {{disputed_amount}}",
                "Contact : {{customer_email}} — {{contact_phone}}",
                "Réponse apportée et date :",
            ],
        },
        "responses": responses(
            "Votre réclamation a bien été reçue et nous y apportons toute notre attention.",
            "Nous disposons de tous les éléments nécessaires à l’examen de votre réclamation "
            "{{reference}} et vous répondrons par écrit.",
        ),
    },
    {
        "key": "contact_details_update",
        "version": 1,
        "name": "Changement d’adresse et de coordonnées",
        "summary": "Mise à jour de l’adresse, du téléphone ou de l’e-mail d’un client.",
        "icon": "map-pin",
        "fields": [
            field(
                "client_name",
                "Client",
                description=(
                    "Nom et prénom (ou raison sociale) du client dont les coordonnées changent."
                ),
            ),
            field(
                "client_reference",
                "Numéro de client ou de contrat",
                description=(
                    "Référence qui identifie le client chez le destinataire : numéro de client, "
                    "de contrat, d’adhérent ou de compte."
                ),
            ),
            field(
                "new_address",
                "Nouvelle adresse",
                "address",
                required=False,
                description=(
                    "Nouvelle adresse postale complète du client. Ignorer l’ancienne adresse, "
                    "même si elle est rappelée."
                ),
            ),
            field(
                "effective_date",
                "Date d’effet",
                "date",
                required=False,
                description="Date à partir de laquelle les nouvelles coordonnées s’appliquent.",
            ),
            field(
                "new_phone",
                "Nouveau téléphone",
                "phone",
                required=False,
                description="Nouveau numéro de téléphone du client.",
            ),
            field(
                "new_email",
                "Nouvel e-mail",
                "email",
                required=False,
                description=(
                    "Nouvelle adresse e-mail que le client demande d’enregistrer, si elle est "
                    "explicitement donnée comme telle."
                ),
            ),
            field(
                "birth_date",
                "Date de naissance",
                "date",
                required=False,
                description="Date de naissance du client, utilisée pour confirmer son identité.",
                rules={"must_be_past": True},
            ),
        ],
        "expected_documents": [
            "Justificatif de domicile de moins de 3 mois (changement d’adresse)",
            "Pièce d’identité en cours de validité",
        ],
        "coherence_rules": [
            "Le nom du justificatif de domicile doit être celui du client.",
            "La nouvelle adresse doit être celle du justificatif de domicile.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": (
            "Identifier le client par sa référence et vérifier que la demande vient bien de lui "
            "(adresse d’expédition connue, date de naissance, pièce d’identité). Un changement "
            "d’adresse se justifie par un document de moins de trois mois. En assurance, un "
            "déménagement peut modifier le risque : le signaler au gestionnaire du contrat."
        ),
        "demo": [
            "Déménagement justifié",
            "Justificatif de domicile absent",
            "Client non identifié",
        ],
        "template": {
            "name": "Fiche de mise à jour des coordonnées",
            "title": "Mise à jour des coordonnées — {{client_name}}",
            "lines": [
                "Référence : {{client_reference}}",
                "Nouvelle adresse : {{new_address}}",
                "Date d’effet : {{effective_date}}",
                "Nouveau téléphone : {{new_phone}} — nouvel e-mail : {{new_email}}",
                "Mise à jour effectuée par (nom, date) :",
            ],
        },
        "responses": responses(
            "Votre demande de mise à jour de coordonnées a bien été reçue.",
            "Votre demande {{reference}} est complète. Vos nouvelles coordonnées seront "
            "enregistrées après vérification.",
        ),
    },
    {
        "key": "bank_details_change",
        "version": 1,
        "name": "Changement de coordonnées bancaires",
        "summary": "Enregistrement sécurisé du nouveau RIB d’un client, assuré ou fournisseur.",
        "icon": "landmark",
        "fields": [
            field(
                "requester_name",
                "Nom ou raison sociale",
                description=(
                    "Nom du titulaire du contrat, du compte client ou du compte fournisseur dont "
                    "le RIB change. Ne pas le confondre avec le titulaire du compte bancaire."
                ),
            ),
            field(
                "contract_reference",
                "Numéro de contrat, de client ou de fournisseur",
                description=(
                    "Référence qui identifie le demandeur chez le destinataire : numéro de "
                    "contrat, de client, d’adhérent ou de fournisseur."
                ),
            ),
            field(
                "iban",
                "Nouvel IBAN",
                "iban",
                document_types=["bank_details"],
                description=(
                    "IBAN du nouveau compte à enregistrer. Ignorer l’ancien compte, même s’il est "
                    "rappelé."
                ),
            ),
            field(
                "account_holder",
                "Titulaire du compte",
                document_types=["bank_details"],
                description=(
                    "Titulaire du nouveau compte bancaire tel qu’il est écrit sur le RIB ou à "
                    "côté de l’IBAN."
                ),
            ),
            field(
                "bic",
                "BIC",
                required=False,
                document_types=["bank_details"],
                description="Code BIC (ou SWIFT) de la banque du nouveau compte.",
            ),
            field(
                "effective_date",
                "Date d’effet",
                "date",
                required=False,
                description="Date à partir de laquelle le nouveau compte doit être utilisé.",
            ),
            field(
                "contact_phone",
                "Téléphone",
                "phone",
                required=False,
                description="Numéro de téléphone du demandeur indiqué dans le message.",
            ),
        ],
        "expected_documents": [
            "RIB du nouveau compte",
            "Mandat de prélèvement SEPA signé (si le compte est prélevé)",
            "Pièce d’identité du demandeur ou du signataire",
        ],
        "coherence_rules": [
            "Le titulaire du nouveau compte doit correspondre au demandeur.",
            "La demande doit venir d’une adresse déjà connue pour ce contrat ou ce tiers.",
        ],
        "thresholds": {"automatic": 0.95, "human_review": 0.8},
        "procedure": (
            "Le changement de RIB est une voie de fraude au virement très courante : ne jamais "
            "l’appliquer sur la seule foi d’un e-mail. Vérifier que le titulaire du compte est "
            "bien le demandeur, puis confirmer par un contre-appel à un numéro déjà enregistré, "
            "jamais à celui du message. Pour un compte prélevé, mettre à jour le mandat SEPA "
            "selon votre procédure interne."
        ),
        "demo": [
            "Nouveau RIB au nom du demandeur",
            "RIB au nom d’un tiers",
            "Demande sans RIB joint",
        ],
        "template": {
            "name": "Fiche de changement de RIB",
            "title": "Changement de coordonnées bancaires — {{requester_name}}",
            "lines": [
                "Référence : {{contract_reference}}",
                "Nouvel IBAN : {{iban}} — BIC : {{bic}}",
                "Titulaire du compte : {{account_holder}}",
                "Date d’effet : {{effective_date}}",
                "Contre-appel effectué le, au numéro, par :",
            ],
        },
        "responses": responses(
            "Votre demande de changement de coordonnées bancaires a bien été reçue.",
            "Votre demande {{reference}} est complète. Par sécurité, nous pouvons vous "
            "contacter pour confirmer ce changement avant de l’appliquer.",
        ),
    },
    {
        "key": "hr_application",
        "version": 2,
        "name": "Candidature RH",
        "summary": "Enregistrement d’une candidature et de ses pièces pour le recruteur.",
        "icon": "user",
        "fields": [
            field(
                "candidate_name",
                "Nom du candidat",
                description="Prénom et nom de la personne qui candidate.",
            ),
            field(
                "candidate_email",
                "E-mail",
                "email",
                description=(
                    "Adresse e-mail personnelle du candidat, indiquée sur le CV ou en signature."
                ),
            ),
            field(
                "position",
                "Poste visé",
                description=(
                    "Intitulé du poste ou référence de l’offre à laquelle le candidat répond ; "
                    "« candidature spontanée » si le candidat l’écrit ainsi."
                ),
            ),
            field(
                "candidate_phone",
                "Téléphone",
                "phone",
                required=False,
                description="Numéro de téléphone du candidat.",
            ),
            field(
                "availability_date",
                "Date de disponibilité",
                "date",
                required=False,
                description="Date à partir de laquelle le candidat peut prendre son poste.",
            ),
            field(
                "experience_years",
                "Années d’expérience",
                "integer",
                required=False,
                description=(
                    "Nombre d’années d’expérience professionnelle que le candidat annonce "
                    "lui-même. Ne pas le calculer à partir du CV."
                ),
            ),
        ],
        "expected_documents": ["CV", "Lettre de motivation (si demandée par l’offre)"],
        "coherence_rules": [
            "Les coordonnées du CV doivent correspondre à celles du message.",
            "Le poste visé doit correspondre à une offre ouverte ou être une candidature spontanée.",
        ],
        "thresholds": {"automatic": 0.88, "human_review": 0.68},
        "procedure": (
            "Vérifier la présence du CV et transmettre au recruteur uniquement des éléments en "
            "lien direct avec le poste : aucune donnée sur la situation familiale, la santé ou "
            "l’origine. Informer le candidat du traitement de ses données ; sans suite donnée, "
            "la CNIL recommande de ne pas les conserver plus de deux ans après le dernier contact."
        ),
        "demo": ["Candidature complète", "CV absent", "Candidature spontanée"],
        "template": {
            "name": "Fiche candidat",
            "title": "Candidature — {{candidate_name}}",
            "lines": [
                "Poste visé : {{position}}",
                "E-mail : {{candidate_email}} — téléphone : {{candidate_phone}}",
                "Disponibilité : {{availability_date}}",
                "Années d’expérience annoncées : {{experience_years}}",
            ],
        },
        "responses": responses(
            "Votre candidature a bien été reçue et nous vous en remercions.",
            "Votre candidature {{reference}} est complète et transmise à l’équipe de recrutement.",
        ),
    },
    # ------------------------------------------------------------------------------ assurance
    {
        # Field keys are frozen: the evaluation dataset relies on them.
        "key": "insurance_claim",
        "version": 2,
        "name": "Déclaration de sinistre",
        "summary": "Enregistrement d’une déclaration de sinistre et contrôle des justificatifs.",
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
        "expected_documents": [
            "Déclaration de sinistre ou constat amiable",
            "Photographies des dommages",
            "Factures, devis ou justificatifs de valeur",
            "Récépissé de dépôt de plainte (vol, vandalisme)",
        ],
        "coherence_rules": [
            "La date du sinistre doit être comprise dans la période de garantie du contrat.",
            "Le déclarant doit être l’assuré, son représentant ou un bénéficiaire.",
            "La déclaration doit être faite dans le délai prévu au contrat.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": (
            "Vérifier que le contrat était en vigueur à la date du sinistre et que la garantie "
            "concernée est souscrite. Contrôler le délai de déclaration prévu au contrat (en "
            "règle générale cinq jours ouvrés, deux jours ouvrés en cas de vol), puis la présence "
            "des preuves avant d’ouvrir l’instruction ou de missionner un expert."
        ),
        "demo": ["Sinistre documenté", "Contrat introuvable", "Date hors période de garantie"],
        "template": {
            "name": "Fiche d’ouverture de sinistre",
            "title": "Sinistre — contrat {{policy_number}}",
            "lines": [
                "Déclarant : {{claimant_name}}",
                "Date du sinistre : {{incident_date}}",
                "Lieu du sinistre : {{incident_location}}",
                "Montant estimé des dommages : {{estimated_amount}}",
                "Garantie mise en jeu et gestionnaire :",
            ],
        },
        "responses": responses(
            "Votre déclaration de sinistre a bien été reçue.",
            "Votre déclaration de sinistre {{reference}} est complète. Un gestionnaire "
            "l’étudie et reviendra vers vous.",
        ),
    },
    {
        "key": "insurance_termination",
        "version": 1,
        "name": "Résiliation de contrat d’assurance",
        "summary": "Enregistrement d’une demande de résiliation et contrôle de son motif.",
        "icon": "file-x",
        "fields": [
            field(
                "policy_number",
                "Numéro de contrat",
                description="Numéro du contrat d’assurance que le demandeur veut résilier.",
            ),
            field(
                "policyholder_name",
                "Souscripteur",
                description=(
                    "Nom du souscripteur du contrat à résilier, même si la demande est envoyée "
                    "par un nouvel assureur ou un mandataire."
                ),
            ),
            field(
                "termination_reason",
                "Motif de résiliation",
                required=False,
                description=(
                    "Motif invoqué, tel qu’il est écrit : échéance, résiliation à tout moment "
                    "après un an (loi Hamon), avis d’échéance tardif (loi Chatel), vente du "
                    "véhicule ou du bien, déménagement, changement de situation, hausse de tarif, "
                    "décès…"
                ),
            ),
            field(
                "requested_effective_date",
                "Date d’effet souhaitée",
                "date",
                required=False,
                description=(
                    "Date à laquelle le demandeur souhaite que le contrat prenne fin, et non la "
                    "date du courrier."
                ),
            ),
            field(
                "insured_item",
                "Risque assuré",
                required=False,
                description=(
                    "Ce que couvre le contrat : véhicule et immatriculation, adresse du logement, "
                    "personne assurée…"
                ),
            ),
            field(
                "new_insurer_name",
                "Nouvel assureur",
                required=False,
                description=(
                    "Nom du nouvel assureur lorsqu’il effectue la résiliation pour le compte du "
                    "souscripteur."
                ),
            ),
            field(
                "contact_email",
                "E-mail du souscripteur",
                "email",
                required=False,
                description=(
                    "Adresse e-mail du souscripteur pour lui confirmer la résiliation. Ignorer "
                    "celles du destinataire."
                ),
            ),
        ],
        "expected_documents": [
            "Demande de résiliation signée",
            "Justificatif du motif (certificat de cession, acte de vente, nouveau bail…)",
            "Mandat de résiliation (demande émise par le nouvel assureur)",
        ],
        "coherence_rules": [
            "Le demandeur doit être le souscripteur du contrat ou son mandataire.",
            "Le motif invoqué doit ouvrir droit à résiliation à la date demandée.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": (
            "Identifier le contrat et vérifier que le demandeur est le souscripteur ou dispose "
            "d’un mandat. Qualifier le motif : il fixe le préavis et la date d’effet (échéance "
            "avec préavis de deux mois, résiliation à tout moment après un an avec effet un mois "
            "après réception, événement justifié par une pièce). Ces délais dépendent du contrat "
            "et ne valent pas pour tous les contrats professionnels : les vérifier. Confirmer par écrit la date de "
            "fin du contrat et le remboursement éventuel de la cotisation."
        ),
        "demo": [
            "Résiliation après un an",
            "Vente du véhicule sans certificat de cession",
            "Demande du nouvel assureur",
        ],
        "template": {
            "name": "Confirmation de résiliation",
            "title": "Résiliation du contrat {{policy_number}}",
            "lines": [
                "Souscripteur : {{policyholder_name}}",
                "Risque assuré : {{insured_item}}",
                "Motif : {{termination_reason}}",
                "Date d’effet souhaitée : {{requested_effective_date}}",
                "Nouvel assureur : {{new_insurer_name}}",
                "Date de fin de contrat retenue :",
            ],
        },
        "responses": responses(
            "Votre demande de résiliation a bien été reçue.",
            "Votre demande de résiliation {{reference}} est complète. Nous vous "
            "confirmerons par écrit la date de fin de votre contrat.",
        ),
    },
    {
        "key": "insurance_certificate_request",
        "version": 1,
        "name": "Demande d’attestation d’assurance",
        "summary": "Préparation d’une attestation d’assurance à partir de la demande reçue.",
        "icon": "file-badge",
        "fields": [
            field(
                "policy_number",
                "Numéro de contrat",
                description="Numéro du contrat d’assurance pour lequel l’attestation est demandée.",
            ),
            field(
                "policyholder_name",
                "Assuré",
                description=(
                    "Nom de l’assuré ou raison sociale de l’entreprise assurée qui doit figurer "
                    "sur l’attestation."
                ),
            ),
            field(
                "certificate_type",
                "Attestation demandée",
                description=(
                    "Nature de l’attestation demandée, telle qu’elle est écrite : responsabilité "
                    "civile, habitation, véhicule, scolaire, décennale, multirisque "
                    "professionnelle…"
                ),
            ),
            field(
                "recipient_name",
                "Destinataire de l’attestation",
                required=False,
                description=(
                    "Tiers à qui l’attestation est destinée : bailleur, donneur d’ordre, maître "
                    "d’ouvrage, école, organisateur…"
                ),
            ),
            field(
                "period_start",
                "Début de la période à attester",
                "date",
                required=False,
                description="Premier jour de la période que l’attestation doit couvrir.",
                rules={
                    "cross_checks": [
                        {"with": "period_end", "operator": "date_before", "on_failure": "warning"}
                    ]
                },
            ),
            field(
                "period_end",
                "Fin de la période à attester",
                "date",
                required=False,
                description="Dernier jour de la période que l’attestation doit couvrir.",
            ),
            field(
                "delivery_email",
                "E-mail d’envoi",
                "email",
                required=False,
                description=(
                    "Adresse e-mail à laquelle envoyer l’attestation, si elle diffère de celle de "
                    "l’expéditeur."
                ),
            ),
        ],
        "expected_documents": [
            "Demande du bailleur, du donneur d’ordre ou du maître d’ouvrage (si elle existe)",
        ],
        "coherence_rules": [
            "Le contrat doit être en vigueur et à jour de cotisation sur la période attestée.",
            "La garantie attestée doit être souscrite au contrat.",
        ],
        "thresholds": {"automatic": 0.9, "human_review": 0.72},
        "procedure": (
            "Vérifier que le demandeur est l’assuré ou son représentant, que le contrat est en "
            "vigueur et à jour de cotisation, et que la garantie demandée est souscrite. "
            "L’attestation reprend les garanties et la période réellement couvertes, jamais "
            "celles souhaitées par le destinataire."
        ),
        "demo": [
            "Attestation de responsabilité civile",
            "Contrat suspendu pour impayé",
            "Garantie non souscrite",
        ],
        "template": {
            "name": "Attestation d’assurance",
            "title": "Attestation d’assurance — {{certificate_type}}",
            "lines": [
                "Nous attestons que {{policyholder_name}} est titulaire du contrat "
                "n° {{policy_number}}.",
                "Période couverte : du {{period_start}} au {{period_end}}.",
                "Attestation établie à la demande de l’assuré pour : {{recipient_name}}.",
                "La présente attestation ne peut engager l’assureur au-delà des conditions et "
                "limites du contrat auquel elle se réfère.",
                "Fait le, signature et cachet :",
            ],
        },
        "responses": responses(
            "Votre demande d’attestation a bien été reçue.",
            "Votre demande d’attestation {{reference}} est complète. L’attestation vous "
            "sera adressée après vérification de votre contrat.",
        ),
    },
    # ---------------------------------------------------------------- banque, gestion d’actifs
    {
        "key": "kyc_legal_entity",
        "version": 1,
        "name": "Entrée en relation — personne morale",
        "summary": "Constitution du dossier de connaissance client (KYC) d’une société.",
        "icon": "scale",
        "fields": [
            field(
                "company_name",
                "Raison sociale",
                description=(
                    "Dénomination légale de la société qui entre en relation, telle qu’elle "
                    "figure sur son extrait Kbis."
                ),
            ),
            field(
                "registration_number",
                "SIREN",
                "registration_number",
                description=(
                    "Numéro SIREN ou SIRET de la société (ou numéro d’immatriculation étranger), "
                    "sans son libellé."
                ),
            ),
            field(
                "registered_address",
                "Siège social",
                "address",
                description="Adresse complète du siège social de la société.",
            ),
            field(
                "legal_representative",
                "Représentant légal",
                description=(
                    "Nom et prénom du dirigeant habilité à engager la société (président, gérant, "
                    "directeur général), et non un simple contact."
                ),
            ),
            field(
                "beneficial_owners",
                "Bénéficiaires effectifs",
                "long_text",
                description=(
                    "Personnes physiques qui détiennent plus de 25 % du capital ou des droits de "
                    "vote, ou qui contrôlent la société, avec leur pourcentage s’il est indiqué."
                ),
            ),
            field(
                "contact_email",
                "E-mail du contact",
                "email",
                description=(
                    "Adresse e-mail de l’interlocuteur de la société pour ce dossier. Ignorer "
                    "celles du destinataire."
                ),
            ),
            field(
                "legal_form",
                "Forme juridique",
                required=False,
                description="Forme juridique de la société : SAS, SARL, SA, SCI, association…",
            ),
            field(
                "business_activity",
                "Activité",
                required=False,
                description="Activité principale de la société ou son code NAF.",
            ),
            field(
                "kbis_date",
                "Date de l’extrait Kbis",
                "date",
                required=False,
                document_types=["registration_proof"],
                description=(
                    "Date de délivrance de l’extrait Kbis (mention « à jour au » ou « extrait "
                    "du »), et non la date d’immatriculation de la société."
                ),
                rules={"max_age_days": 92, "on_failure": "human_review"},
            ),
            field(
                "tax_residence_country",
                "Pays de résidence fiscale",
                required=False,
                description="Pays de résidence fiscale déclaré par la société.",
            ),
            field(
                "lei",
                "Identifiant LEI",
                required=False,
                description=(
                    "Identifiant d’entité juridique (LEI) de la société : vingt caractères, "
                    "lettres et chiffres."
                ),
            ),
        ],
        "expected_documents": [
            "Extrait Kbis de moins de 3 mois",
            "Statuts à jour certifiés conformes",
            "Pièce d’identité du représentant légal",
            "Déclaration des bénéficiaires effectifs",
            "Auto-certification de résidence fiscale (FATCA / CRS)",
            "Derniers comptes annuels",
        ],
        "coherence_rules": [
            "La raison sociale, le siège et le représentant légal doivent être ceux du Kbis.",
            "L’extrait Kbis doit dater de moins de trois mois.",
            "Les bénéficiaires effectifs déclarés doivent être cohérents avec les statuts.",
        ],
        "thresholds": {"automatic": 0.95, "human_review": 0.8},
        "procedure": (
            "Identifier la société et vérifier son identité sur un extrait Kbis récent, "
            "identifier le représentant légal et ses pouvoirs, puis les bénéficiaires effectifs. "
            "Recueillir l’objet de la relation, l’activité et la résidence fiscale. Filtrer la "
            "société, ses dirigeants et ses bénéficiaires effectifs (gel des avoirs, personnes "
            "politiquement exposées) et attribuer le niveau de risque avant toute opération. "
            "L’entrée en relation reste une décision humaine."
        ),
        "demo": [
            "Dossier complet",
            "Kbis de plus de trois mois",
            "Bénéficiaires effectifs non déclarés",
        ],
        "template": {
            "name": "Fiche de connaissance client — personne morale",
            "title": "Fiche KYC — {{company_name}}",
            "lines": [
                "Forme juridique : {{legal_form}} — SIREN : {{registration_number}} — "
                "LEI : {{lei}}",
                "Siège social : {{registered_address}}",
                "Activité : {{business_activity}}",
                "Représentant légal : {{legal_representative}}",
                "Bénéficiaires effectifs : {{beneficial_owners}}",
                "Résidence fiscale : {{tax_residence_country}}",
                "Extrait Kbis du : {{kbis_date}}",
                "Contact : {{contact_email}}",
                "Niveau de risque et décision (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre dossier d’entrée en relation a bien été reçu.",
            "Votre dossier {{reference}} est complet. Il est transmis pour analyse ; nous "
            "reviendrons vers vous à l’issue des vérifications.",
        ),
    },
    {
        "key": "fund_order",
        "version": 1,
        "name": "Ordre de souscription ou de rachat",
        "summary": "Saisie et contrôle d’un ordre sur parts de fonds reçu par e-mail.",
        "icon": "trending-up",
        "fields": [
            field(
                "investor_name",
                "Investisseur",
                description=(
                    "Nom ou raison sociale du porteur de parts qui donne l’ordre, et non celui "
                    "de la société de gestion ou du destinataire."
                ),
            ),
            field(
                "account_number",
                "Numéro de compte",
                description=(
                    "Numéro du compte-titres, du compte de l’investisseur ou du registre sur "
                    "lequel l’ordre doit être exécuté."
                ),
            ),
            field(
                "order_direction",
                "Sens de l’ordre",
                description=(
                    "Sens de l’ordre tel qu’il est écrit : souscription (achat) ou rachat (vente)."
                ),
            ),
            field(
                "isin",
                "Code ISIN",
                description=(
                    "Code ISIN de la part de fonds visée par l’ordre : douze caractères "
                    "commençant par deux lettres, recopiés sans espace."
                ),
                rules={"regex": "[A-Z]{2}[A-Z0-9]{9}[0-9]"},
            ),
            field(
                "fund_name",
                "Fonds et part",
                required=False,
                description="Nom du fonds et de la catégorie de part visés par l’ordre.",
            ),
            field(
                "amount",
                "Montant",
                "decimal",
                required=False,
                description=(f"Montant de l’ordre lorsqu’il est exprimé en devise. {AMOUNT_HINT}"),
            ),
            field(
                "quantity",
                "Nombre de parts",
                "decimal",
                required=False,
                description="Nombre de parts lorsque l’ordre est exprimé en quantité.",
            ),
            field(
                "order_date",
                "Date de l’ordre",
                "date",
                required=False,
                description="Date à laquelle l’ordre est donné ou signé.",
            ),
            field(
                "signatory_name",
                "Signataire",
                required=False,
                description="Nom de la personne qui signe l’ordre pour le compte de l’investisseur.",
            ),
        ],
        "expected_documents": [
            "Bulletin de souscription ou ordre de rachat signé",
            "Justificatif d’origine des fonds (selon le montant)",
        ],
        "coherence_rules": [
            "L’ordre doit indiquer un montant ou un nombre de parts, pas les deux.",
            "Le code ISIN doit correspondre au fonds et à la part nommés.",
            "Le signataire doit être habilité sur le compte de l’investisseur.",
        ],
        "thresholds": {"automatic": 0.96, "human_review": 0.85},
        "procedure": (
            "Vérifier que l’investisseur est connu et son dossier à jour, que le signataire est "
            "habilité et que l’ordre est complet : sens, code ISIN, montant ou nombre de parts. "
            "Relever l’heure de réception : un ordre reçu après l’heure limite de centralisation "
            "du fonds est exécuté sur la valeur liquidative suivante. Aucun ordre n’est transmis "
            "sans validation humaine."
        ),
        "demo": [
            "Souscription en montant",
            "Rachat sans code ISIN",
            "Ordre reçu après l’heure limite",
        ],
        "template": {
            "name": "Fiche d’ordre",
            "title": "Ordre — {{investor_name}}",
            "lines": [
                "Compte : {{account_number}}",
                "Sens : {{order_direction}}",
                "Fonds : {{fund_name}} — ISIN : {{isin}}",
                "Montant : {{amount}} — nombre de parts : {{quantity}}",
                "Date de l’ordre : {{order_date}} — signataire : {{signatory_name}}",
                "Heure de réception et valeur liquidative applicable :",
                "Validation (nom, date, signature) :",
            ],
        },
        "responses": responses(
            "Votre ordre a bien été reçu. Cet accusé de réception ne vaut pas confirmation "
            "d’exécution.",
            "Votre ordre {{reference}} est complet et transmis pour validation. Un avis "
            "d’opéré vous sera adressé après exécution.",
        ),
    },
)


def catalog_item(key: str) -> dict[str, Any] | None:
    return next((item for item in CATALOG if item["key"] == key), None)
