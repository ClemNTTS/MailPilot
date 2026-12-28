import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { IntlProvider } from "use-intl";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import fr from "@/messages/fr";

import { FieldPicker } from "./field-picker";
import type { FieldSuggestion } from "./field-suggestions";
import { RulesEditor } from "./rules-editor";

beforeAll(() => {
  // cmdk measures and scrolls its list; jsdom has neither.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function French({ children }: { children: React.ReactNode }) {
  return (
    <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
      {children}
    </IntlProvider>
  );
}

function Editor({ initial = "{}" }: { initial?: string }) {
  const [text, setText] = useState(initial);
  return (
    <French>
      <RulesEditor
        fieldType="text"
        rulesText={text}
        setRulesText={setText}
        otherFields={[{ key: "siret", label: "SIRET" }]}
      />
    </French>
  );
}

describe("RulesEditor", () => {
  it("inserts an example in one click, keeping what is already there", () => {
    render(<Editor initial={'{"on_failure": "blocked"}'} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Insérer l’exemple : Imposer le format d’une référence interne",
      }),
    );
    expect(
      JSON.parse(
        screen.getByLabelText<HTMLTextAreaElement>("Règles JSON").value,
      ),
    ).toEqual({ on_failure: "blocked", regex: "REF-\\d{4}-\\d{5}" });
  });

  it("says in French what is wrong and offers the way back", () => {
    render(<Editor initial={'{"min_length": 3}'} />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("Règles JSON");
    fireEvent.change(box, { target: { value: '{"min_length": 3,}' } });
    expect(screen.getByRole("alert")).toHaveTextContent("virgule en trop");
    expect(
      screen.getByRole("button", {
        name: "Insérer l’exemple : Limiter le nombre de caractères",
      }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Revenir aux dernières règles valides",
      }),
    );
    expect(box.value).toBe('{"min_length": 3}');
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("warns about a rule that would have no effect", () => {
    render(<Editor initial={'{"min": 3}'} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Sans effet pour ce type d’information : min",
    );
  });
});

const suggestion = (values: Partial<FieldSuggestion>): FieldSuggestion => ({
  key: "iban",
  label: "IBAN",
  description: "",
  ai_optimized_description: null,
  field_type: "iban",
  required: false,
  validation_rules: {},
  accepted_sources: [],
  allowed_document_types: [],
  origins: [],
  from_template_only: false,
  already_added: false,
  ...values,
});

describe("FieldPicker", () => {
  it("searches as you type and shows label, type and origin", async () => {
    const items = [
      suggestion({
        key: "internal_reference",
        label: "Référence interne",
        field_type: "text",
        required: true,
        origins: [
          {
            kind: "case_type",
            id: "1",
            name: "Onboarding fournisseur",
            version: 2,
            status: "published",
          },
        ],
      }),
      suggestion({
        origins: [
          {
            kind: "case_type",
            id: "2",
            name: "Sinistre",
            version: 1,
            status: "draft",
          },
        ],
        already_added: true,
      }),
      suggestion({
        key: "date_signature",
        label: "Date signature",
        field_type: "text",
        from_template_only: true,
        origins: [
          {
            kind: "template",
            id: "3",
            name: "Fiche fournisseur",
            version: 1,
            status: "published",
          },
        ],
      }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ items }), { status: 200 }),
      ),
    );
    const picked: string[] = [];
    render(
      <French>
        <QueryClientProvider client={new QueryClient()}>
          <FieldPicker
            caseTypeId="type-1"
            onPick={(item) => {
              picked.push(item.key);
              return false;
            }}
          />
        </QueryClientProvider>
      </French>,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reprendre un champ existant" }),
    );
    const reference = await screen.findByText("Référence interne");
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/case-types/type-1/field-suggestions",
      expect.anything(),
    );
    expect(screen.getByText("Texte · indispensable")).toBeInTheDocument();
    expect(
      screen.getByText("Type : Onboarding fournisseur"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Template : Fiche fournisseur"),
    ).toBeInTheDocument();
    expect(screen.getByText("Type : Sinistre (brouillon)")).toBeInTheDocument();
    // Already in this type: shown, but cannot be added twice.
    expect(screen.getByText("IBAN").closest("[cmdk-item]")).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    fireEvent.change(screen.getByLabelText("Rechercher un champ existant"), {
      target: { value: "fiche fourn" },
    });
    await waitFor(() =>
      expect(screen.queryByText("Référence interne")).toBeNull(),
    );
    expect(screen.getByText("Date signature")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Rechercher un champ existant"), {
      target: { value: "reference" },
    });
    fireEvent.click(await screen.findByText("Référence interne"));
    expect(picked).toEqual(["internal_reference"]);
    expect(reference).toBeDefined();
  });
});
