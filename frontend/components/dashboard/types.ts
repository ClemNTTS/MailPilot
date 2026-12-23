import type { components } from "@/lib/api-schema";

/** `GET /api/v1/metrics`. `ai` is null for whoever does not manage the settings: the
 *  cost of the engine is theirs. */
export type Metrics = components["schemas"]["MetricsOut"];
