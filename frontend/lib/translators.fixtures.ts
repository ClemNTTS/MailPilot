import { createTranslator } from "use-intl";

import en from "../messages/en";
import fr from "../messages/fr";
import type { T } from "./i18n";

/** Real translators for the tests of the label helpers: the texts asserted are the shipped ones. */
export const frT: T = createTranslator({ locale: "fr", messages: fr });
export const enT: T = createTranslator({ locale: "en", messages: en });
