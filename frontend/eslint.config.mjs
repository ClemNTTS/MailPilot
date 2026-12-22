import { FlatCompat } from "@eslint/eslintrc";
import path from "node:path";
import { fileURLToPath } from "node:url";

const directory = path.dirname(fileURLToPath(import.meta.url));
const compat = new FlatCompat({ baseDirectory: directory });

const config = [
  ...compat.extends("next/core-web-vitals"),
  {
    ignores: [
      ".next/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    // Every text on screen comes from the message files: a text written in the markup is
    // a text that will not be translated.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["**/*.test.tsx"],
    rules: {
      "react/jsx-no-literals": [
        "error",
        {
          noStrings: false,
          ignoreProps: true,
          // Punctuation between two pieces of data, and names that are the same everywhere.
          allowedStrings: [
            "Ctrl K",
            "MailPilot",
            "IMAP",
            "SMTP",
            "· SMTP",
            "ms",
            "v",
            "·",
            "—",
            "…",
            "(",
            ")",
            "/",
            ":",
            ".",
            "+",
          ],
        },
      ],
    },
  },
];

export default config;
