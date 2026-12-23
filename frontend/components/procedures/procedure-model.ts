export type Procedure = {
  id: string;
  name: string;
  filename: string;
  status: string;
  version?: number;
  security_status?: string;
  security_detail?: string;
};
export type Citation = {
  chunk_id: string;
  procedure_id: string;
  excerpt: string;
  page?: number;
  score: number;
};
export type Chunk = {
  id: string;
  content: string;
  page?: number;
  section?: string;
  chunk_index: number;
};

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
