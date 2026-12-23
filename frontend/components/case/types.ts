import type { components } from "@/lib/api-schema";

export type ExtractedValue = components["schemas"]["ExtractedValue"];
export type CaseValue = components["schemas"]["CaseFieldValue"];
export type CaseEmail = components["schemas"]["EmailMessageOut"];
/** An attachment as the case screen shows it (see the CONTRACT note where the case is read). */
export type CaseAttachment = {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  status: string;
  page_count?: number | null;
  security_reason?: string | null;
  antivirus_status?: string | null;
  download_url: string;
};
export type PipelineStep = components["schemas"]["PipelineStep"];
/** A generated document whose snapshot is spelled out (same CONTRACT note). */
export type CaseDocument = Omit<
  components["schemas"]["GeneratedDocument"],
  "input_snapshot"
> & {
  input_snapshot?: {
    template_version?: number;
    values?: Record<string, unknown>;
  };
};
export type Detail = Omit<
  components["schemas"]["CaseDetail"],
  "attachments" | "documents"
> & {
  attachments: CaseAttachment[];
  documents: CaseDocument[];
};
export type PortalLink = components["schemas"]["PublicPortalLinkOut"];
