import type { BadgeTone } from "./case-status";

type Entry = { label: string; tone?: BadgeTone };

function lookup(map: Record<string, Entry>, key?: string): Required<Entry> {
  const entry = key ? map[key] : undefined;
  return {
    label: entry?.label ?? key ?? "—",
    tone: entry?.tone ?? "secondary",
  };
}

const risks: Record<string, Entry> = {
  low: { label: "Risque faible", tone: "success" },
  medium: { label: "Risque moyen", tone: "warning" },
  high: { label: "Risque élevé", tone: "destructive" },
};
const priorities: Record<string, Entry> = {
  low: { label: "Priorité basse" },
  normal: { label: "Priorité normale" },
  high: { label: "Priorité haute", tone: "warning" },
  urgent: { label: "Urgent", tone: "destructive" },
};
const reviewStatuses: Record<string, Entry> = {
  open: { label: "À traiter", tone: "warning" },
  claimed: { label: "Prise en charge" },
  in_progress: { label: "En cours" },
  approved: { label: "Approuvée", tone: "success" },
  rejected: { label: "Rejetée", tone: "destructive" },
  resolved: { label: "Résolue", tone: "success" },
  closed: { label: "Clôturée" },
};
const validationResults: Record<string, Entry> = {
  pass: { label: "Conforme", tone: "success" },
  passed: { label: "Conforme", tone: "success" },
  warning: { label: "À vérifier", tone: "warning" },
  fail: { label: "Non conforme", tone: "destructive" },
  failed: { label: "Non conforme", tone: "destructive" },
  blocked: { label: "Bloquant", tone: "destructive" },
  human_review: { label: "À valider", tone: "warning" },
  missing: { label: "Manquant" },
  optional_missing: { label: "Optionnel" },
};
const severities: Record<string, Entry> = {
  info: { label: "information" },
  low: { label: "faible" },
  medium: { label: "moyenne" },
  warning: { label: "avertissement" },
  high: { label: "élevée" },
  blocking: { label: "bloquante" },
  critical: { label: "critique" },
};
const runStatuses: Record<string, Entry> = {
  queued: { label: "En file" },
  pending: { label: "En attente" },
  running: { label: "En cours" },
  waiting: { label: "Nouvel essai programmé", tone: "warning" },
  completed: { label: "Terminé", tone: "success" },
  failed: { label: "Échec", tone: "destructive" },
  skipped: { label: "Ignoré" },
};
const triggers: Record<string, Entry> = {
  automatic: { label: "Traitement automatique" },
  email_import: { label: "Réception d’un e-mail" },
  ingestion: { label: "Réception d’un e-mail" },
  email: { label: "Réception d’un e-mail" },
  manual: { label: "Relance manuelle" },
  retry: { label: "Relance manuelle" },
  correction: { label: "Correction d’une valeur" },
  portal: { label: "Dépôt sur le portail" },
  scheduled: { label: "Planifié" },
};
const steps: Record<string, Entry> = {
  ingestion: { label: "Réception" },
  security: { label: "Contrôle de sécurité" },
  antivirus: { label: "Antivirus" },
  text_extraction: { label: "Lecture des documents" },
  classification: { label: "Classification" },
  structured_extraction: { label: "Extraction des champs" },
  normalization: { label: "Normalisation" },
  validation: { label: "Contrôles métier" },
  completeness: { label: "Complétude" },
  decision: { label: "Décision" },
  automatic_response: { label: "Réponse automatique" },
  rag: { label: "Analyse des procédures" },
  review: { label: "Validation humaine" },
  indexing: { label: "Indexation" },
};
const sources: Record<string, Entry> = {
  email: { label: "Corps de l’e-mail" },
  email_body: { label: "Corps de l’e-mail" },
  attachment: { label: "Pièce jointe" },
  combined: { label: "E-mail et pièces jointes" },
  human: { label: "Saisie manuelle" },
  portal: { label: "Portail externe" },
  external_portal: { label: "Portail externe" },
  external: { label: "Source externe" },
};
const linkStatuses: Record<string, Entry> = {
  active: { label: "Actif", tone: "success" },
  used: { label: "Utilisé" },
  expired: { label: "Expiré" },
  revoked: { label: "Révoqué" },
};

const attachmentStatuses: Record<string, Entry> = {
  queued: { label: "En attente de lecture" },
  completed: { label: "Lu", tone: "success" },
  empty: { label: "Aucun texte lisible", tone: "warning" },
  failed: { label: "Lecture en échec", tone: "destructive" },
  quarantined: { label: "Isolé", tone: "destructive" },
};

export const attachmentStatusLabel = (key?: string) =>
  lookup(attachmentStatuses, key);
export const stepKeys = Object.keys(steps);
// The sandbox plays a shorter pipeline with a few steps of its own.
const sandboxSteps: Record<string, Entry> = {
  ...steps,
  ingestion: { label: "Chargement de l’e-mail" },
  attachments: { label: "Contrôle des pièces jointes" },
  text_ocr: { label: "Lecture du texte" },
  completeness_risk: { label: "Complétude et risque" },
  reply: { label: "Préparation de la réponse" },
};
export const sandboxStepLabel = (key?: string) =>
  lookup(sandboxSteps, key).label;
const versionStatuses: Record<string, Entry> = {
  draft: { label: "brouillon" },
  published: { label: "publié" },
  archived: { label: "archivé" },
};
export const versionStatusLabel = (key?: string) =>
  lookup(versionStatuses, key).label;
export const riskLabel = (key?: string) => lookup(risks, key);
export const priorityLabel = (key?: string) => lookup(priorities, key);
export const reviewStatusLabel = (key?: string) => lookup(reviewStatuses, key);
export const validationLabel = (key?: string) => lookup(validationResults, key);
export const severityLabel = (key?: string) => lookup(severities, key).label;
export const runStatusLabel = (key?: string) => lookup(runStatuses, key);
export const triggerLabel = (key?: string) => lookup(triggers, key).label;
export const stepLabel = (key?: string) => lookup(steps, key).label;
export const sourceLabel = (key?: string) => lookup(sources, key).label;
export const linkStatusLabel = (key?: string) => lookup(linkStatuses, key);

/** Display tiers only: the acceptance threshold itself lives in the case type. */
export function confidenceTone(confidence: number): BadgeTone {
  if (confidence >= 0.85) return "success";
  if (confidence >= 0.5) return "warning";
  return "destructive";
}
