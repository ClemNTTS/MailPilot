import type { Locale } from "@/lib/i18n";
import type fr from "@/messages/fr";

// French is the source: a key that is not in it does not compile.
declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof fr;
  }
}
