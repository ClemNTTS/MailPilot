import { cleanup, render, screen } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import { afterEach, describe, expect, it } from "vitest";

import type { ExchangeState } from "@/lib/exchange";
import fr from "@/messages/fr";

import { CaseSummary } from "./case-summary";
import type { Detail } from "./types";

afterEach(cleanup);

function show(caseType: Detail["case_type"], openType = true) {
  const data = {
    case: { status: "incomplete", completeness_score: 40 },
    case_type: caseType,
    validations: [],
    emails: [],
  } as unknown as Detail;
  render(
    <IntlProvider locale="fr" messages={fr} timeZone="Europe/Paris">
      <CaseSummary
        data={data}
        risk={{ label: "Risque faible", tone: "secondary" }}
        missing={[]}
        uncertain={[]}
        failedChecks={[]}
        exchange={
          {
            title: "",
            detail: "",
            turn: "",
            tone: "secondary",
          } as ExchangeState
        }
        received={[]}
        openType={openType}
      />
    </IntlProvider>,
  );
}

describe("the type of a case on its page", () => {
  it("names the type and the version the case was handled with", () => {
    show({ id: "t2", name: "Fournisseur", version: 2, is_active: true });
    const link = screen.getByRole("link", { name: "Fournisseur" });
    expect(link).toHaveAttribute("href", "/case-types/t2");
    expect(screen.getByText("Version 2 · En vigueur")).toBeInTheDocument();
  });

  it("says so when the version of the case has been replaced", () => {
    show({
      id: "t1",
      name: "Fournisseur",
      version: 1,
      is_active: false,
      active_version: 2,
    });
    expect(
      screen.getByText("Version 1 · Remplacée par la version 2"),
    ).toBeInTheDocument();
  });

  it("names the type without a link for an account that cannot read the configuration", () => {
    show({ id: "t1", name: "Fournisseur", version: 1, is_active: true }, false);
    expect(screen.getByText("Fournisseur")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
