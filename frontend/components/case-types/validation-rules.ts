/**
 * The checks the server really applies to a field (backend/app/validators.py,
 * services.validate_case, coherence.holder_threshold). Nothing else is read: a key
 * missing from this file is stored and silently ignored.
 */

export type Rules = Record<string, unknown>;

export type RulesReading =
  { rules: Rules; error?: undefined } | { rules?: undefined; error: string };

/** Reads the JSON box; a mistake comes back as a sentence, never as a parser error. */
export function readRules(text: string): RulesReading {
  const trimmed = text.trim();
  if (!trimmed) return { rules: {} };
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch {
    return { error: describeJsonMistake(trimmed) };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      error:
        "Les règles doivent être entourées d’accolades : elles commencent par { et finissent par }. Pour n’avoir aucune règle, écrivez simplement {}.",
    };
  }
  return { rules: value as Rules };
}

function describeJsonMistake(text: string): string {
  const start = "Ce texte ne peut pas être lu. ";
  if (!text.startsWith("{") || !text.endsWith("}")) {
    return `${start}Il doit commencer par { et finir par }.`;
  }
  if (/[“”«»]/.test(text) || /'[^']*'\s*:/.test(text)) {
    return `${start}Utilisez uniquement des guillemets droits doubles ("…") autour des noms et des textes.`;
  }
  if (/,\s*[}\]]/.test(text)) {
    return `${start}Il y a une virgule en trop juste avant une accolade ou un crochet fermant.`;
  }
  if (/[{,]\s*[A-Za-z_]\w*\s*:/.test(text)) {
    return `${start}Chaque nom de règle doit être entre guillemets doubles, par exemple "regex".`;
  }
  return `${start}Vérifiez les guillemets doubles autour des noms et des textes, la virgule entre deux règles, et les accolades { } au début et à la fin. Le plus sûr : cliquez sur « Revenir aux dernières règles valides », puis sur « Insérer » à côté d’un exemple.`;
}

const textTypes = ["text", "long_text", "address", "document"];
const dateTypes = ["date", "datetime"];
export const crossOperators: Array<[value: string, meaning: string]> = [
  ["equals", "les deux informations doivent être identiques"],
  ["not_equals", "les deux informations doivent être différentes"],
  ["contains", "cette information doit contenir l’autre"],
  ["date_before", "cette date doit être avant l’autre"],
  ["date_after", "cette date doit être après l’autre"],
  [
    "country_matches_iban",
    "cette information est un pays, et l’autre un IBAN du même pays",
  ],
];
const failures = ["warning", "human_review", "blocked"];

/** Which field types read which key. `undefined` means every type. */
const appliesTo: Record<string, string[] | undefined> = {
  on_failure: undefined,
  cross_checks: undefined,
  regex: [...textTypes, "registration_number"],
  min_length: textTypes,
  max_length: textTypes,
  allowed_values: ["enum"],
  must_be_past: dateTypes,
  must_be_future: dateTypes,
  max_age_days: dateTypes,
  country: ["phone", "registration_number"],
  holder_match_threshold: ["iban"],
};

export type RuleExample = {
  /** Unique, also used as the React key. */
  id: string;
  title: string;
  /** One plain sentence: what the check does. */
  meaning: string;
  /** What "Insérer" merges into the box. */
  example: Rules;
  /** Already settable with a plain control above the advanced panel. */
  hasControl?: boolean;
  /** Why the example cannot be inserted as is. */
  unavailable?: string;
};

/** The rules that exist for this kind of information, each with something to copy. */
export function ruleExamples(
  fieldType: string,
  otherFields: Array<{ key: string; label: string }> = [],
): RuleExample[] {
  const items: RuleExample[] = [];
  if (textTypes.includes(fieldType) && fieldType !== "document") {
    items.push(
      {
        id: "regex-reference",
        title: "Imposer le format d’une référence interne",
        meaning:
          "La valeur entière doit suivre ce modèle. Ici : « REF- », quatre chiffres, un tiret, cinq chiffres (REF-2026-00042). \\d veut dire « un chiffre », {4} « quatre fois ».",
        example: { regex: "REF-\\d{4}-\\d{5}" },
      },
      {
        id: "regex-postcode",
        title: "N’accepter que cinq chiffres (code postal)",
        meaning:
          "Refuse toute valeur qui n’est pas faite d’exactement cinq chiffres.",
        example: { regex: "\\d{5}" },
      },
      {
        id: "regex-invoice",
        title: "Deux lettres puis des chiffres (numéro de facture)",
        meaning:
          "Ici : « FA » suivi de six à huit chiffres (FA202600). [A-Z] voudrait dire « une lettre majuscule ».",
        example: { regex: "FA\\d{6,8}" },
      },
      {
        id: "length",
        title: "Limiter le nombre de caractères",
        meaning:
          "La valeur doit compter au moins min_length et au plus max_length caractères.",
        example: { min_length: 3, max_length: 80 },
        hasControl: true,
      },
    );
  }
  if (fieldType === "registration_number") {
    items.push({
      id: "regex-registration",
      title: "Numéro d’entreprise étranger au format imposé",
      meaning:
        "Remplace le contrôle SIREN/SIRET par votre modèle : la clé de contrôle française n’est alors plus vérifiée. Le numéro est comparé sans espaces, points ni tirets, en majuscules. Ici : numéro belge « BE0 » suivi de neuf chiffres. « country » est seulement noté avec le résultat.",
      example: { regex: "BE0\\d{9}", country: "BE" },
    });
  }
  if (fieldType === "enum") {
    items.push({
      id: "allowed-values",
      title: "Liste des réponses acceptées",
      meaning:
        "Toute autre valeur est refusée. L’écriture doit être exactement la même, majuscules comprises.",
      example: { allowed_values: ["Virement", "Prélèvement"] },
      hasControl: true,
    });
  }
  if (dateTypes.includes(fieldType)) {
    items.push(
      {
        id: "date-past",
        title: "Date passée et récente",
        meaning:
          "must_be_past refuse aujourd’hui et le futur ; max_age_days refuse une date plus ancienne que ce nombre de jours (90 = document de moins de trois mois).",
        example: { must_be_past: true, max_age_days: 90 },
        hasControl: true,
      },
      {
        id: "date-future",
        title: "Date à venir",
        meaning:
          "must_be_future refuse aujourd’hui et le passé (une échéance, une date de livraison).",
        example: { must_be_future: true },
        hasControl: true,
      },
    );
  }
  if (fieldType === "phone") {
    items.push({
      id: "phone-country",
      title: "Pays des numéros écrits sans indicatif",
      meaning:
        "Un numéro sans « +32 » ou « +33 » est lu comme un numéro de ce pays (code à deux lettres). Sans cette règle : la France.",
      example: { country: "BE" },
      hasControl: true,
    });
  }
  if (fieldType === "iban") {
    items.push({
      id: "holder-threshold",
      title: "Tolérance sur le nom du titulaire du RIB",
      meaning:
        "Ressemblance minimale, de 0 à 1, entre le titulaire lu sur le RIB et le nom de la société. Plus le nombre est élevé, plus le contrôle est strict. Sans cette règle : 0.62.",
      example: { holder_match_threshold: 0.8 },
    });
  }
  const other = otherFields[0];
  items.push(
    {
      id: "cross-check",
      title: "Comparer avec une autre information du dossier",
      meaning: other
        ? `« with » désigne l’autre information par son identifiant technique (ici « ${other.label} »). « operator » dit quoi vérifier : ${crossOperators.map(([value, meaning]) => `${value} (${meaning})`).join(" ; ")}. Majuscules et accents ne comptent pas.`
        : "Vérifie que deux informations du dossier sont cohérentes entre elles (identiques, différentes, une date avant l’autre…).",
      example: {
        cross_checks: [
          {
            with: other?.key ?? "identifiant_de_l_autre_information",
            operator: "equals",
            on_failure: "human_review",
          },
        ],
      },
      unavailable: other
        ? undefined
        : "Ajoutez d’abord l’autre information à ce type de dossier.",
    },
    {
      id: "on-failure",
      title: "Que faire si le contrôle échoue",
      meaning:
        "warning : le signaler sans bloquer ; human_review : demander à quelqu’un de vérifier (valeur habituelle) ; blocked : bloquer le dossier.",
      example: { on_failure: "blocked" },
      hasControl: true,
    },
  );
  return items;
}

/** Adds an example to the current rules; comparisons pile up instead of replacing each other. */
export function mergeExample(rules: Rules, example: Rules): Rules {
  const next: Rules = { ...rules, ...example };
  if (Array.isArray(example.cross_checks)) {
    const current = Array.isArray(rules.cross_checks) ? rules.cross_checks : [];
    const known = new Set(current.map((item) => JSON.stringify(item)));
    next.cross_checks = [
      ...current,
      ...example.cross_checks.filter(
        (item) => !known.has(JSON.stringify(item)),
      ),
    ];
  }
  return next;
}

/** What would be refused on save, or published and then block: said before sending. */
export function ruleErrors(rules: Rules, fieldKeys?: string[]): string[] {
  const errors: string[] = [];
  if ("regex" in rules) {
    try {
      new RegExp(String(rules.regex));
    } catch {
      errors.push(
        "Le modèle « regex » est mal écrit : vérifiez que chaque parenthèse, crochet ou accolade ouvert est bien refermé.",
      );
    }
  }
  if ("allowed_values" in rules && !Array.isArray(rules.allowed_values)) {
    errors.push(
      '« allowed_values » doit être une liste entre crochets, par exemple ["Virement", "Prélèvement"].',
    );
  }
  for (const key of ["min_length", "max_length", "max_age_days"]) {
    if (key in rules && !Number.isInteger(rules[key])) {
      errors.push(`« ${key} » doit être un nombre entier, sans guillemets.`);
    }
  }
  if ("on_failure" in rules && !failures.includes(String(rules.on_failure))) {
    errors.push(
      '« on_failure » doit valoir "warning", "human_review" ou "blocked".',
    );
  }
  if ("cross_checks" in rules) {
    const checks = rules.cross_checks;
    if (!Array.isArray(checks)) {
      errors.push("« cross_checks » doit être une liste entre crochets [ ].");
    } else {
      for (const check of checks as Array<Record<string, unknown> | null>) {
        if (
          !check ||
          typeof check !== "object" ||
          typeof check.with !== "string"
        ) {
          errors.push(
            'Chaque comparaison de « cross_checks » doit nommer l’autre information avec "with".',
          );
          continue;
        }
        if (fieldKeys && !fieldKeys.includes(check.with)) {
          errors.push(
            `La comparaison vise « ${check.with} », qui n’existe pas dans ce type de dossier.`,
          );
        }
        const operator = String(check.operator ?? "equals");
        if (!crossOperators.some(([value]) => value === operator)) {
          errors.push(`La comparaison « ${operator} » n’existe pas.`);
        }
        if (!failures.includes(String(check.on_failure ?? "human_review"))) {
          errors.push(
            'Dans une comparaison, « on_failure » doit valoir "warning", "human_review" ou "blocked".',
          );
        }
      }
    }
  }
  return errors;
}

/** Keys the server stores but never reads for this kind of information. */
export function ignoredRules(rules: Rules, fieldType: string): string[] {
  return Object.keys(rules).filter((key) => {
    if (!(key in appliesTo)) return true;
    const types = appliesTo[key];
    return types !== undefined && !types.includes(fieldType);
  });
}

/** Comparisons that point to a field this type does not have would block its publication. */
export function withoutDanglingChecks(
  rules: Rules,
  fieldKeys: string[],
): { rules: Rules; dropped: number } {
  if (!Array.isArray(rules.cross_checks)) return { rules, dropped: 0 };
  const checks = rules.cross_checks as Array<{ with?: unknown }>;
  const kept = checks.filter(
    (check) =>
      typeof check?.with === "string" && fieldKeys.includes(check.with),
  );
  const next = { ...rules };
  if (kept.length) next.cross_checks = kept;
  else delete next.cross_checks;
  return { rules: next, dropped: checks.length - kept.length };
}
