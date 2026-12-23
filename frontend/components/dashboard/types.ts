export type Metrics = {
  activity?: Array<{ date: string; received: number; settled: number }>;
  by_status: Record<string, number>;
  total: number;
  human_review_rate: number;
  pipeline: {
    executions: number;
    failed_executions: number;
    steps: number;
    failed_steps: number;
    error_rate: number;
    average_latency_ms: number;
    extraction_success_rate: number;
  };
  /** Null for whoever does not manage the settings: the cost of the engine is theirs. */
  ai: { tokens: number } | null;
  files: { count: number; bytes: number; quarantined: number };
  reviews: { total: number; open: number };
  mailboxes: Array<{
    id: string;
    name: string;
    status: string;
    send_only?: boolean;
    last_sync_at?: string;
    last_uid_processed?: number;
  }>;
};
