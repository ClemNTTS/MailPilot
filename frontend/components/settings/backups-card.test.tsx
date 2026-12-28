import { cleanup, render, screen } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it } from "vitest";

import fr from "@/messages/fr";

import { BackupsView, type Backups } from "./backups-card";

afterEach(cleanup);

const HEALTHY: Backups = {
  installed: true,
  alive: true,
  enabled: true,
  at: "03:00",
  keep: 7,
  problem: "",
  last: {
    at: "2026-12-28T02:00:04Z",
    file: "auto-mailpilot-20261228-030004.tar",
    size: 143360,
  },
  failure: null,
};

const show = (state: Partial<Backups>) =>
  render(
    <IntlProvider locale="fr" messages={fr} timeZone="UTC">
      <BackupsView state={{ ...HEALTHY, ...state }} />
    </IntlProvider>,
  );

describe("the scheduled backups in the settings", () => {
  it("shows the last backup, its size and the schedule", () => {
    show({});
    expect(screen.getByText("Active")).toBeTruthy();
    const last = screen.getByText(/Dernière sauvegarde/).textContent ?? "";
    expect(last).toContain("28 décembre 2026");
    // The space before the unit is a non-breaking one.
    expect(last).toMatch(/140\sko/);
    expect(
      screen.getByText(/auto-mailpilot-20261228-030004\.tar/),
    ).toBeTruthy();
    expect(screen.getByText(/Chaque jour à 03:00/).textContent).toContain(
      "7 archives",
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("makes a failure visible, with what the backup said and what is kept", () => {
    show({
      failure: {
        at: "2026-12-29T02:00:04Z",
        detail: ["1/3 Base de données", "pg_dump: error: no route"],
      },
    });
    expect(screen.getByText("En échec")).toBeTruthy();
    const alert = screen.getByRole("status").textContent ?? "";
    expect(alert).toContain("29 décembre 2026");
    expect(alert).toContain("pg_dump: error: no route");
    // The last valid one is still shown: it was not removed.
    expect(screen.getByText(/Dernière sauvegarde/)).toBeTruthy();
  });

  it("says when no backup was made yet, and when the first one is due", () => {
    show({ last: null });
    expect(
      screen.getByText(/Aucune sauvegarde planifiée/).textContent,
    ).toContain("03:00");
  });

  it("tells apart switched off, stopped, and absent from the installation", () => {
    show({ enabled: false, at: null });
    expect(screen.getByText("Désactivée")).toBeTruthy();
    expect(screen.getByText(/BACKUP_AT/)).toBeTruthy();
    cleanup();
    show({ alive: false });
    expect(screen.getByText("Arrêtée")).toBeTruthy();
    // Nothing promises a backup while none can be made.
    expect(screen.getByText(/mais le service est arrêté/)).toBeTruthy();
    cleanup();
    show({ alive: false, last: null });
    expect(screen.queryByText(/la première sera prise/)).toBeNull();
    cleanup();
    // Switched off and not running, a failure left from before: off, and nothing retried.
    show({
      alive: false,
      enabled: false,
      at: null,
      keep: null,
      failure: { at: "2026-12-29T02:00:04Z", detail: [] },
    });
    expect(screen.getByText("Désactivée")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    show({ alive: false });
    expect(screen.getByRole("status").textContent).toContain(
      "docker compose up -d backup-schedule",
    );
    cleanup();
    show({ installed: false, alive: false, enabled: false, last: null });
    expect(screen.getByText("Non installée")).toBeTruthy();
    expect(screen.getByText(/docker-compose\.yml/)).toBeTruthy();
    expect(screen.queryByText(/Chaque jour/)).toBeNull();
  });

  it("shows a setting that could not be read", () => {
    show({ problem: "BACKUP_AT=25:00 n'est pas une heure (HH:MM)." });
    expect(screen.getByText(/BACKUP_AT=25:00/)).toBeTruthy();
  });
});
