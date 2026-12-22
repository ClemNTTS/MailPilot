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

import Login from "./page";

const location = { assign: vi.fn(), replace: vi.fn(), search: "" };

function answer(status: number, body: unknown = {}) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

/** An installed MailPilot whose sign-in answers as told. */
function server(signIn: () => Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? signIn()
        : answer(url.includes("/setup") ? 200 : 401, { needs_setup: false }),
    ),
  );
}

async function signIn() {
  render(
    <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
      <Login />
    </IntlProvider>,
  );
  const button = await screen.findByRole("button", { name: "Se connecter" });
  fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
    target: { value: "virginie@martin.example" },
  });
  fireEvent.change(screen.getByLabelText("Mot de passe"), {
    target: { value: "une phrase facile à retenir" },
  });
  fireEvent.click(button);
}

beforeEach(() => {
  vi.stubGlobal("location", location);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("sign-in", () => {
  it("opens the dashboard", async () => {
    server(() => answer(200));
    await signIn();
    await waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith("/dashboard"),
    );
  });

  it("says a wrong password is wrong", async () => {
    server(() => answer(401, { code: "invalid_credentials" }));
    await signIn();
    expect(await screen.findByText(fr.login.error.credentials)).toBeTruthy();
  });

  it.each([
    [5, "Réessayez dans 5 secondes."],
    [1, "Réessayez dans 1 seconde."],
    [160, "Réessayez dans 3 minutes."],
    [600, "Réessayez dans 10 minutes."],
  ])("says how long to wait after %i s of delay", async (wait, sentence) => {
    server(() =>
      answer(429, {
        code: "login_attempts_exceeded",
        detail: { retry_after: wait },
      }),
    );
    await signIn();
    expect(
      await screen.findByText(`Trop de tentatives de connexion. ${sentence}`),
    ).toBeTruthy();
  });

  it("does not read a refusal without a delay as a wrong password", async () => {
    server(() => answer(429, {}));
    await signIn();
    expect(await screen.findByText(fr.login.error.tooMany)).toBeTruthy();
  });
});
