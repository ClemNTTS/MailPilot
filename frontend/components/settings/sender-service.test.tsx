import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import fr from "@/messages/fr";

import { SenderService } from "./sender-card";
import type { Provider } from "./sender";

afterEach(cleanup);

const GMAIL = {
  id: "gmail",
  label: "Gmail",
  password_supported: true,
  requires_app_password: true,
  setup_steps: ["Activez la validation en deux étapes.", "Créez le code."],
  setup_url: "https://myaccount.google.com/apppasswords",
} as Provider;

const show = (props: Partial<React.ComponentProps<typeof SenderService>>) =>
  render(
    <IntlProvider locale="fr" messages={fr}>
      <SenderService
        service={GMAIL}
        byHand={false}
        searching={false}
        unknown={false}
        guided
        onToggle={() => {}}
        {...props}
      />
    </IntlProvider>,
  );

describe("the service of the application's sending address", () => {
  it("names the service, what it asks for, and where to get it", () => {
    show({});
    expect(screen.getByText("Gmail")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    const link = screen.getByRole("link", {
      name: /Créer le mot de passe d’application/,
    });
    expect(link.getAttribute("href")).toBe(GMAIL.setup_url);
  });

  it("leaves the server one press away, and says which way the press goes", () => {
    const toggle = vi.fn();
    show({ onToggle: toggle });
    const button = screen.getByRole("button", {
      name: "Régler le serveur moi-même",
    });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledOnce();
    cleanup();
    show({ byHand: true });
    expect(
      screen.getByRole("button", { name: "Masquer les réglages du serveur" }),
    ).toBeTruthy();
  });

  it("does not repeat the steps on an account already set", () => {
    show({ guided: false });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("warns when the service refuses passwords", () => {
    show({
      service: { ...GMAIL, label: "Outlook", password_supported: false },
    });
    expect(screen.getByText(/Outlook refuse le plus souvent/)).toBeTruthy();
  });

  it("says when it is searching, and when it found nothing", () => {
    show({ service: undefined, searching: true });
    expect(screen.getByText(/Recherche du service/)).toBeTruthy();
    cleanup();
    show({ service: undefined, unknown: true });
    expect(screen.getByText(/n’a pas reconnu le service/)).toBeTruthy();
    cleanup();
    // Nothing typed yet: nothing to say.
    const { container } = show({ service: undefined });
    expect(container.textContent).toBe("");
    // One live region, there from the start: what changes in it is announced.
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});
