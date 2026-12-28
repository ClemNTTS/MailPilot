import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { components } from "@/lib/api-schema";
import fr from "@/messages/fr";

import { VersionCard } from "./version-card";

type Version = components["schemas"]["VersionOut"];
type Step = components["schemas"]["UpdateStepOut"];

const IDLE: Version["self_update"] = {
  installed: true,
  pinned: false,
  available: true,
  state: "idle",
  requested: false,
  log: [],
  steps: [],
};

function version(self: Partial<Version["self_update"]>): Version {
  return {
    current: "0.10.0",
    check_enabled: true,
    latest: "0.11.0",
    update_available: true,
    release_url: null,
    checked_at: "2026-12-28T09:00:00Z",
    published_at: null,
    commands: ["docker compose pull", "docker compose up -d"],
    self_update: { ...IDLE, ...self },
  };
}

function open(answer: Version) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(answer), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
        <VersionCard />
      </IntlProvider>
    </QueryClientProvider>,
  );
}

const steps = (...status: Step["status"][]): Step[] =>
  (["backup", "images", "restart"] as const).map((key, index) => ({
    key,
    status: status[index],
  }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("version card", () => {
  it("shows the three steps of an update and where it is", async () => {
    open(
      version({ state: "running", steps: steps("done", "running", "pending") }),
    );
    const list = await screen.findByRole("list", {
      name: "Étapes de la mise à jour",
    });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Sauvegarde complèteTerminé",
      "Téléchargement des imagesEn cours",
      "Redémarrage de l’applicationÀ venir",
    ]);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-label")).toBe(
      "Étape 2 sur 3 : Téléchargement des images",
    );
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
  });

  it("says at which step an update stopped", async () => {
    open(
      version({ state: "failed", steps: steps("done", "failed", "pending") }),
    );
    const list = await screen.findByRole("list", {
      name: "Étapes de la mise à jour",
    });
    expect(within(list).getByText("Échec")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("says the one command that gives the button, then the manual way", async () => {
    open(version({ installed: false, available: false }));
    expect(
      await screen.findByText(/Pour avoir ici un bouton « Mettre à jour »/),
    ).toBeTruthy();
    expect(
      screen.getByText("docker compose --profile self-update up -d"),
    ).toBeTruthy();
    expect(screen.getByText(/droits root sur le serveur/)).toBeTruthy();
    expect(screen.getByText("Ou mettez à jour à la main :")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Mettre à jour vers/ }),
    ).toBeNull();
  });

  it("offers the button once the updater runs", async () => {
    open(version({}));
    expect(
      await screen.findByRole("button", { name: "Mettre à jour vers 0.11.0" }),
    ).toBeTruthy();
    expect(screen.queryByText(/self-update/)).toBeNull();
  });
});
