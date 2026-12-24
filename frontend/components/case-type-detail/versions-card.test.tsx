import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import fr from "@/messages/fr";

import type { CaseType } from "./types";
import { VersionsCard } from "./versions-card";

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

describe("the versions of a type", () => {
  const versions = [
    version({ id: "v3", version: 3, status: "draft" }),
    version({ id: "v2", version: 2, is_active: true }),
    version({ id: "v1", version: 1 }),
  ];

  it("names the one in force and lets an earlier one be put back, once confirmed", async () => {
    const calls = server();
    const onChanged = vi.fn(() => Promise.resolve());
    show(
      <VersionsCard
        id="v3"
        versions={{ data: versions }}
        manage
        onChanged={onChanged}
      />,
    );
    const rows = screen.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Version 3.*Brouillon.*affichée/),
      expect.stringMatching(/Version 2.*En vigueur/),
      expect.stringMatching(/Version 1.*Remplacée/),
    ]);
    // Only a published version that is not in force can be put back.
    expect(screen.getAllByRole("button", { name: /Remettre/ })).toHaveLength(1);

    fireEvent.click(
      within(rows[2]).getByRole("button", {
        name: "Remettre en vigueur la version 1",
      }),
    );
    expect(calls).toEqual([]);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Les nouveaux dossiers seront traités avec la version 1 au lieu de la version 2",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remettre en vigueur" }),
    );

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls).toEqual([
      {
        method: "POST",
        url: expect.stringContaining("/case-types/v1/activate"),
      },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent(
      "La version 1 est de nouveau en vigueur",
    );
  });

  it("offers nothing to an account that cannot change the types", () => {
    show(
      <VersionsCard
        id="v2"
        versions={{ data: versions }}
        manage={false}
        onChanged={() => Promise.resolve()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Remettre/ })).toBeNull();
  });
});
