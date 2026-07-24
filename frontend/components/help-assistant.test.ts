import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HelpAssistant } from "./help-assistant";

const mocks = vi.hoisted(() => ({
  apiJson: vi.fn(),
  pathname: vi.fn(() => "/exceptions"),
}));

vi.mock("@/app/api", () => ({ apiJson: mocks.apiJson }));
vi.mock("next/navigation", () => ({ usePathname: mocks.pathname }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: {
      items: [
        "Quelle exception traiter en priorité ?",
        "Comment résoudre une exception ?",
      ],
    },
  }),
}));

const baseReply = {
  answer: "Commencez par l’exception la plus prioritaire.",
  steps: ["Cliquez sur « Examiner »."],
  limits: "Aucune action n’a été exécutée.",
  warning: null,
  follow_up: "Voulez-vous que je détaille la vérification ?",
  sources: ["Page Centre des exceptions"],
  topic: "exceptions",
  page_title: "Centre des exceptions",
};

beforeEach(() => {
  mocks.apiJson.mockReset();
  mocks.pathname.mockReturnValue("/exceptions");
});

afterEach(cleanup);

describe("HelpAssistant", () => {
  it("is hidden on public routes", () => {
    mocks.pathname.mockReturnValue("/login");
    render(createElement(HelpAssistant));

    expect(
      screen.queryByRole("button", { name: "Ouvrir l’assistant d’aide" }),
    ).not.toBeInTheDocument();
  });

  it("shows contextual suggestions and sends bounded conversation history", async () => {
    let chatCount = 0;
    mocks.apiJson.mockImplementation(async (url: string) => {
      if (url.includes("/suggestions")) {
        return { items: ["Quelle exception traiter en priorité ?"] };
      }
      chatCount += 1;
      return chatCount === 1
        ? baseReply
        : {
            ...baseReply,
            answer: "Vérifiez maintenant la cause et les preuves.",
            follow_up: "",
          };
    });
    render(createElement(HelpAssistant));

    fireEvent.click(
      screen.getByRole("button", { name: "Ouvrir l’assistant d’aide" }),
    );
    expect(screen.getByText(/Aide pour Centre des exceptions/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Quelle exception traiter en priorité ?",
      }),
    );

    expect(
      await screen.findByText("Commencez par l’exception la plus prioritaire."),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Voulez-vous que je détaille la vérification ?",
      }),
    );
    expect(
      await screen.findByText("Vérifiez maintenant la cause et les preuves."),
    ).toBeVisible();

    const chatCalls = mocks.apiJson.mock.calls.filter(
      ([url]) => url === "/api/v1/help/chat",
    );
    expect(chatCalls).toHaveLength(2);
    const firstBody = JSON.parse(chatCalls[0][1].body);
    const secondBody = JSON.parse(chatCalls[1][1].body);
    expect(firstBody.page_context).toBe("/exceptions");
    expect(firstBody.screen_context.page_title).toBe("Centre des exceptions");
    expect(secondBody.history).toEqual([
      {
        role: "user",
        content: "Quelle exception traiter en priorité ?",
      },
      {
        role: "assistant",
        content: baseReply.answer,
        topic: "exceptions",
      },
    ]);
  });

  it("renders sensitive warnings and exact action labels", async () => {
    mocks.apiJson.mockResolvedValue({
      ...baseReply,
      warning:
        "Enregistrer la décision clôt la revue et conserve sa justification.",
    });
    render(createElement(HelpAssistant));

    fireEvent.click(
      screen.getByRole("button", { name: "Ouvrir l’assistant d’aide" }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Votre question" }), {
      target: { value: "Que change une décision ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    expect(await screen.findByText("Attention :")).toBeVisible();
    expect(screen.getByText(/Cliquez sur « Examiner »/)).toBeVisible();
    expect(screen.getByText(/clôt la revue/)).toBeVisible();
  });

  it("keeps the conversation visible when the API is unavailable", async () => {
    mocks.apiJson.mockRejectedValue(new Error("Service indisponible"));
    render(createElement(HelpAssistant));

    fireEvent.click(
      screen.getByRole("button", { name: "Ouvrir l’assistant d’aide" }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Votre question" }), {
      target: { value: "Je suis bloqué" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Service indisponible",
    );
    expect(screen.getByText("Je suis bloqué")).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByText("Je consulte l’aide produit…")).toBeNull(),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Votre question" }), {
      target: { value: "Nouvelle tentative" },
    });
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeEnabled();
  });
});
