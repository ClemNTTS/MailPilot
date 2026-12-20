import { BRAND_MARKS } from "@/lib/brand-marks";
import { cn } from "@/lib/utils";

// Which mark stands for each e-mail service and AI engine known to MailPilot.
const MARK_OF: Record<string, string> = {
  // e-mail services
  gmail: "gmail",
  google_workspace: "google",
  outlook: "microsoft",
  microsoft: "microsoft",
  microsoft365: "microsoft",
  ovh: "ovh",
  infomaniak: "infomaniak",
  ionos: "ionos",
  gandi: "gandi",
  zoho: "zoho",
  orange: "orange",
  icloud: "icloud",
  yahoo: "yahoo",
  free: "free",
  laposte: "laposte",
  // AI engines
  openai: "openai",
  gemini: "googlegemini",
  anthropic: "anthropic",
  mistral: "mistralai",
  ollama: "ollama",
  openrouter: "openrouter",
};

type ProviderLogoProps = {
  /** A mail preset id or an AI provider id. */
  provider: string;
  /** Read when there is no mark: its first letter is shown instead. */
  label?: string;
  className?: string;
};

/** The service's mark on a white tile, so that dark marks stay legible on a dark theme.
 * Decorative: the name is always written next to it. */
export function ProviderLogo({
  provider,
  label,
  className,
}: ProviderLogoProps) {
  const mark = BRAND_MARKS[MARK_OF[provider] ?? ""];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md border text-xs font-semibold",
        mark ? "bg-white" : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {mark ? (
        <svg
          viewBox={mark.viewBox ?? "0 0 24 24"}
          className={
            mark.fit === "full"
              ? "size-full"
              : mark.fit === "wide"
                ? "size-[80%]"
                : "size-[60%]"
          }
          fill={mark.hex}
        >
          {mark.shapes ? (
            mark.shapes.map((shape) => (
              <path
                key={shape.path}
                d={shape.path}
                fill={shape.hex}
                transform={
                  shape.shift ? `translate(${shape.shift} 0)` : undefined
                }
              />
            ))
          ) : (
            <path d={mark.path} />
          )}
        </svg>
      ) : (
        (label || provider).trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}
