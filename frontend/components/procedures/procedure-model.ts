import type { components } from "@/lib/api-schema";

export type Procedure = components["schemas"]["ProcedureOut"];
export type Citation = components["schemas"]["ProcedureSearchHitOut"];
export type Chunk = components["schemas"]["ProcedureChunkOut"];

/** Where a document stands, in plain words. An unknown status is shown as received. */
export const documentStatus = {
  queued: "secondary",
  indexing: "secondary",
  indexed: "success",
  superseded: "outline",
  quarantined: "destructive",
  failed: "destructive",
} as const;
export const isDocumentStatus = (
  status: string,
): status is keyof typeof documentStatus =>
  Object.hasOwn(documentStatus, status);

/** How the antivirus check of a file went; anything unknown is still being scanned. */
const securityStatus = {
  clean: "clean",
  not_enabled: "notEnabled",
  infected: "infected",
} as const;
export const securityKey = (status?: string) =>
  status !== undefined && Object.hasOwn(securityStatus, status)
    ? securityStatus[status as keyof typeof securityStatus]
    : "scanning";

// The texts are in the message files, under `procedures.intro`.
export const usefulDocuments = [
  "bankDetails",
  "invoices",
  "supplierAccount",
  "thresholds",
  "fraud",
] as const;
export const steps = ["import", "read", "search", "decide", "update"] as const;
