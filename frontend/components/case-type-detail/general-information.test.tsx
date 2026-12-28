import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import fr from "@/messages/fr";

import { GeneralInformation } from "./general-information";
import type { CaseType } from "./types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function version(overrides: Partial<CaseType>): CaseType {
  return {
    id: "v1",
    family_id: "v1",
    name: "Fournisseur",
    description: "Référencement d’un fournisseur",
    response_templates: {},
    decision_rules: {},
    version: 1,
    status: "published",
    is_active: false,
    active_version: 2,
    active_version_id: "v2",
    created_at: "2026-01-01T00:00:00",
    updated_at: "2026-01-01T00:00:00",
    ...overrides,
  };
}

function server() {
  const calls: Array<{ method: string; url: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET", url });
      return Promise.resolve(
        new Response(JSON.stringify(version({})), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

function show(children: React.ReactNode) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
        {children}
      </IntlProvider>
    </QueryClientProvider>,
  );
}

describe("saving a draft", () => {
  it("says it is saved, and that a draft is not yet in force", async () => {
    const calls = server();
    const onSaved = vi.fn(() => Promise.resolve());
    // The page keeps « Publier » off while the form holds what the server does not.
    const onUnsavedChange = vi.fn();
    show(
      <GeneralInformation
        current={version({ id: "v3", version: 3, status: "draft" })}
        editable
        fields={[]}
        onSaved={onSaved}
        onUnsavedChange={onUnsavedChange}
      />,
    );
    const save = screen.getByRole("button", {
      name: "Enregistrer le brouillon",
    });
    // Nothing to save yet: the button says so instead of doing nothing visible.
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Aucune modification");

    // Clicked anyway, it sends nothing.
    fireEvent.click(save);
    expect(calls).toEqual([]);

    fireEvent.change(screen.getByLabelText("Nom du type"), {
      target: { value: "Fournisseur étranger" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Modifications non enregistrées",
    );
    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(save);

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls).toEqual([
      { method: "PATCH", url: expect.stringContaining("/case-types/v3") },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Brouillon enregistré à \d\d:\d\d\. Pas encore en vigueur/,
    );
    expect(save).toHaveAttribute("aria-disabled", "true");
    expect(onUnsavedChange).toHaveBeenLastCalledWith(false);
    // Still there for the keyboard: a button that goes « disabled » drops the focus.
    expect(save).not.toBeDisabled();
  });
});
