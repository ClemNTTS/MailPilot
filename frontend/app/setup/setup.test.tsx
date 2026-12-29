import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import fr from "@/messages/fr";

import Setup from "./page";

const location = { replace: vi.fn(), assign: vi.fn(), reload: vi.fn() };

function answer(status: number, body: unknown = {}) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

/** Serve the first-run state, then whatever the creation should answer. */
function server(
  state:
    | {
        needs_setup: boolean;
        token_required: boolean;
        locked?: boolean;
        open_at?: string[];
      }
    | "down",
  created: () => Promise<Response> = () => answer(201),
) {
  const calls: Array<{ url: string; body?: Record<string, string> }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (!init?.method || init.method === "GET")
        return state === "down" ? answer(502) : answer(200, state);
      return created();
    }),
  );
  return calls;
}

function open() {
  render(
    <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
      <Setup />
    </IntlProvider>,
  );
}

function fill(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function fillAccount() {
  await screen.findByRole("button", { name: /Créer mon compte/ });
  fill(/Votre nom/, "Virginie Martin");
  fill(/Adresse e-mail/, "virginie@martin.example");
  fill(/^Mot de passe/, "une phrase facile à retenir");
}

beforeEach(() => {
  vi.stubGlobal("location", location);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("first run", () => {
  it("creates the administrator and opens the dashboard", async () => {
    const calls = server({ needs_setup: true, token_required: false });
    open();
    await fillAccount();
    expect(screen.queryByLabelText(/Code d’installation/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    await waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith("/dashboard"),
    );
    expect(calls[1]).toEqual({
      url: "/api/v1/setup",
      body: {
        full_name: "Virginie Martin",
        email: "virginie@martin.example",
        password: "une phrase facile à retenir",
        organization_name: "",
        setup_token: "",
      },
    });
  });

  it("offers no account to a visitor from outside, and says what to do", async () => {
    const calls = server({
      needs_setup: true,
      token_required: false,
      locked: true,
    });
    open();
    expect(
      await screen.findByRole("heading", {
        name: "Il faut d’abord un code d’installation",
      }),
    ).toBeTruthy();
    expect(screen.getByText("SETUP_TOKEN=votre-code")).toBeTruthy();
    expect(screen.getByText(/Vous n’avez rien à faire/)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Créer mon compte/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/^Mot de passe/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Recharger la page" }));
    expect(location.reload).toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("says where to open MailPilot when this address is not the declared one", async () => {
    vi.stubGlobal("location", {
      ...location,
      origin: "http://127.0.0.1:3000",
      hostname: "127.0.0.1",
      port: "3000",
    });
    const calls = server({
      needs_setup: true,
      token_required: false,
      open_at: ["http://localhost:3000"],
    });
    open();
    expect(
      await screen.findByRole("heading", {
        name: "Le premier compte ne se crée pas depuis cette adresse",
      }),
    ).toBeTruthy();
    // Same machine, same port: the declared address opens from here.
    const link = screen.getByRole("link", { name: "http://localhost:3000" });
    expect(link.getAttribute("href")).toBe("http://localhost:3000/setup");
    expect(screen.getByText("http://127.0.0.1:3000")).toBeTruthy();
    expect(
      screen.getByText("FRONTEND_ORIGIN=http://127.0.0.1:3000"),
    ).toBeTruthy();
    // Whoever did not install MailPilot is released first.
    expect(screen.getByText(/Vous n’avez rien à faire/)).toBeTruthy();
    // No form to fill in for nothing.
    expect(
      screen.queryByRole("button", { name: /Créer mon compte/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/^Mot de passe/)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["another port", "http://localhost:3310", "localhost", "3310"],
    ["another computer", "http://192.168.1.5:3000", "192.168.1.5", "3000"],
  ])(
    "names the declared address without a link that leads nowhere (%s)",
    async (_case, origin, hostname, port) => {
      vi.stubGlobal("location", { ...location, origin, hostname, port });
      server({
        needs_setup: true,
        token_required: false,
        open_at: ["http://localhost:3000"],
      });
      open();
      expect(await screen.findByText("http://localhost:3000")).toBeTruthy();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText(`FRONTEND_ORIGIN=${origin}`)).toBeTruthy();
    },
  );

  it("offers the form at the declared address", async () => {
    vi.stubGlobal("location", { ...location, origin: "http://localhost:3000" });
    server({
      needs_setup: true,
      token_required: false,
      open_at: ["http://localhost:3000"],
    });
    open();
    expect(
      await screen.findByRole("button", { name: /Créer mon compte/ }),
    ).toBeTruthy();
  });

  it("explains a refusal for the address instead of reloading for ever", async () => {
    // An older server, or a page the server judges otherwise: nothing said beforehand.
    server({ needs_setup: true, token_required: false }, () =>
      answer(403, { code: "setup_wrong_address" }),
    );
    open();
    await fillAccount();
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    expect(
      await screen.findByRole("heading", {
        name: "Le premier compte ne se crée pas depuis cette adresse",
      }),
    ).toBeTruthy();
    expect(location.reload).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/^Mot de passe/)).toBeNull();
  });

  it("sends an installed MailPilot to the sign-in", async () => {
    server({ needs_setup: false, token_required: false });
    open();
    await waitFor(() =>
      expect(location.replace).toHaveBeenCalledWith("/login"),
    );
    expect(
      screen.queryByRole("button", { name: /Créer mon compte/ }),
    ).toBeNull();
  });

  it("explains each field it refuses, without calling the server", async () => {
    const calls = server({ needs_setup: true, token_required: false });
    open();
    await screen.findByRole("button", { name: /Créer mon compte/ });
    fill(/^Mot de passe/, "court");
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    expect(await screen.findByText("Indiquez votre nom.")).toBeTruthy();
    expect(
      screen.getByText("Saisissez une adresse e-mail valide."),
    ).toBeTruthy();
    expect(
      screen.getByText("Le mot de passe doit contenir au moins 12 caractères."),
    ).toBeTruthy();
    expect(calls).toHaveLength(1);
  });

  it("shows the password on request", async () => {
    server({ needs_setup: true, token_required: false });
    open();
    await fillAccount();
    const password = screen.getByLabelText(/^Mot de passe/);
    expect(password.getAttribute("type")).toBe("password");
    fireEvent.click(
      screen.getByRole("button", { name: "Afficher le mot de passe" }),
    );
    expect(password.getAttribute("type")).toBe("text");
  });

  it("asks for the installation code only when one is set, and says when it is wrong", async () => {
    const calls = server({ needs_setup: true, token_required: true }, () =>
      answer(403, { code: "invalid_setup_token" }),
    );
    open();
    await fillAccount();
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    expect(
      await screen.findByText("Saisissez le code d’installation."),
    ).toBeTruthy();
    expect(calls).toHaveLength(1);
    fill(/Code d’installation/, "devine");
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    expect(
      await screen.findByText("Ce code d’installation n’est pas le bon."),
    ).toBeTruthy();
    expect(location.assign).not.toHaveBeenCalled();
  });

  it("offers the sign-in when someone created the account first", async () => {
    server({ needs_setup: true, token_required: false }, () =>
      answer(409, { code: "setup_already_done" }),
    );
    open();
    await fillAccount();
    fireEvent.click(screen.getByRole("button", { name: /Créer mon compte/ }));
    const link = await screen.findByRole("link", {
      name: "Aller à la connexion",
    });
    expect(link.getAttribute("href")).toBe("/login");
  });

  it("says MailPilot is still starting when the server does not answer", async () => {
    server("down");
    open();
    expect(await screen.findByText("MailPilot démarre encore")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(location.reload).toHaveBeenCalled();
  });
});
