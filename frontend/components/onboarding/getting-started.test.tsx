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

import { type Checklist, GettingStarted } from "./getting-started";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ADMIN = { id: "u1", permissions: ["settings.manage"] };
const NEW: Checklist = {
  ai_engine: false,
  mailbox: false,
  cases: 0,
  demo: { state: "idle", detail: null },
  examples_available: true,
};

function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function server(
  checklist: Checklist,
  session: { id: string; permissions: string[] } = ADMIN,
) {
  const posts: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/me")) return json(session);
      if (init?.method === "POST") {
        posts.push(url);
        if (url.endsWith("/demo/remove")) {
          checklist = {
            ...checklist,
            demo: { state: "removed", detail: null },
          };
          return json({ state: "removed", removed: { cases: 5 } });
        }
        return json({ state: "running", detail: null }, 202);
      }
      return json(checklist);
    }),
  );
  return posts;
}

function open() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
        <GettingStarted />
      </IntlProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("getting started", () => {
  it("starts with the AI engine and shows the examples without it", async () => {
    const posts = server(NEW);
    open();
    expect(await screen.findByText("Mise en route")).toBeTruthy();
    expect(screen.getByText("0 sur 2")).toBeTruthy();
    // « Two steps », counted out of two, numbered one and two: the examples are a
    // detour and carry no number.
    const numbers = screen
      .getAllByRole("listitem")
      .map((step) => step.firstElementChild?.textContent);
    expect(numbers).toEqual(["1", "", "2"]);
    expect(
      screen
        .getByRole("link", { name: /Choisir le moteur d’IA/ })
        .getAttribute("href"),
    ).toBe("/settings#ai-engine");
    expect(screen.getByText(/lus par des règles fixes/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Voir les exemples sans IA" }),
    );
    await waitFor(() => expect(posts).toHaveLength(1));
  });

  it("loads the examples in one click, then follows the loading", async () => {
    const posts = server({ ...NEW, ai_engine: true });
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Charger les exemples" }),
    );
    expect(await screen.findByText("Chargement en cours…")).toBeTruthy();
    expect(posts).toEqual(["/api/v1/demo/load"]);
    expect(
      screen.queryByRole("button", { name: "Charger les exemples" }),
    ).toBeNull();
  });

  it("leads to the cases once the examples are there", async () => {
    server({ ...NEW, ai_engine: true, demo: { state: "done", detail: null } });
    open();
    expect(
      (
        await screen.findByRole("link", { name: /Voir les dossiers/ })
      ).getAttribute("href"),
    ).toBe("/cases");
    expect(screen.getByText("1 sur 2")).toBeTruthy();
  });

  it("removes the examples after saying what goes with them", async () => {
    const posts = server({
      ...NEW,
      ai_engine: true,
      demo: { state: "done", detail: null },
    });
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Retirer les exemples" }),
    );
    // Nothing is removed before the question is answered.
    expect(posts).toEqual([]);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Le retrait est définitif");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Retirer les exemples" }),
    );
    await waitFor(() => expect(posts).toEqual(["/api/v1/demo/remove"]));
    // The step goes with them; what is left is numbered without a gap.
    await waitFor(() =>
      expect(screen.queryByText("Voir MailPilot sur des exemples")).toBeNull(),
    );
    expect(
      screen.queryByRole("button", { name: "Charger les exemples" }),
    ).toBeNull();
    expect(screen.queryByText(/essai facultatif/)).toBeNull();
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[1].textContent).toMatch(/^2Connecter votre boîte e-mail/);
  });

  it("does not offer the examples to an installation without their mail catcher", async () => {
    server({ ...NEW, examples_available: false });
    open();
    expect(
      await screen.findByRole("link", { name: /Choisir le moteur d’IA/ }),
    ).toBeTruthy();
    expect(screen.queryByText("Voir MailPilot sur des exemples")).toBeNull();
    expect(screen.queryByText(/essai facultatif/)).toBeNull();
    expect(screen.getAllByRole("listitem")[1].textContent).toMatch(
      /^2Connecter votre boîte e-mail/,
    );
  });

  it("still lets remove examples loaded before the mail catcher was left out", async () => {
    server({
      ...NEW,
      examples_available: false,
      demo: { state: "done", detail: null },
    });
    open();
    expect(
      await screen.findByRole("button", { name: "Retirer les exemples" }),
    ).toBeTruthy();
  });

  it("says why the loading failed and offers to try again", async () => {
    server({
      ...NEW,
      ai_engine: true,
      demo: { state: "failed", detail: "Import de 01.eml : erreur 500" },
    });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Import de 01.eml",
    );
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Vérifier le moteur d’IA" })
        .getAttribute("href"),
    ).toBe("/settings#ai-engine");
  });

  it("does not send to an engine that was never chosen when the examples fail", async () => {
    server({
      ...NEW,
      demo: { state: "failed", detail: "Import : erreur 500" },
    });
    open();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "transmettez le détail ci-dessous",
    );
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Vérifier le moteur d’IA" }),
    ).toBeNull();
  });

  it("opens the mailbox dialog directly, as the only filled button once the examples are seen", async () => {
    server({ ...NEW, ai_engine: true, demo: { state: "done", detail: null } });
    open();
    const connect = await screen.findByRole("link", {
      name: /Connecter une boîte/,
    });
    expect(connect.getAttribute("href")).toBe("/mailboxes?new=1");
    expect(connect.getAttribute("data-variant")).toBe("default");
    expect(
      screen
        .getByRole("link", { name: /Voir les dossiers/ })
        .getAttribute("data-variant"),
    ).toBe("outline");
  });

  it("says once that MailPilot is ready to who followed the guide", async () => {
    window.localStorage.setItem("mailpilot.gettingStarted.started.u1", "1");
    server({ ...NEW, ai_engine: true, mailbox: true });
    open();
    expect(await screen.findByText("MailPilot est prêt")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(screen.queryByText("MailPilot est prêt")).toBeNull();
    cleanup();
    open();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText("MailPilot est prêt")).toBeNull();
  });

  it("goes away once the engine is chosen and a mailbox connected", async () => {
    server({ ...NEW, ai_engine: true, mailbox: true });
    open();
    await waitFor(() =>
      expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Mise en route")).toBeNull();
  });

  it("folds into one line that brings it back", async () => {
    server(NEW);
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Masquer la mise en route" }),
    );
    expect(screen.queryByText("Choisir le moteur d’IA")).toBeNull();
    cleanup();
    open();
    // Still folded for this account after a reload, and still one click away.
    expect(await screen.findByText("Mise en route · 0 sur 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Reprendre/ }));
    expect(
      await screen.findByRole("link", { name: /Choisir le moteur d’IA/ }),
    ).toBeTruthy();
  });

  it("is not shown to an account that cannot configure MailPilot", async () => {
    server(NEW, { id: "u2", permissions: ["cases.view"] });
    open();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText("Mise en route")).toBeNull();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([url]) => String(url).includes("checklist")),
    ).toBe(false);
  });
});
