import { describe, expect, it } from "vitest";

import { navigation, visibleNavigation } from "./navigation";
import { canFrom } from "./permissions";
import { shippedRoles } from "./permissions.fixtures";
import { enT, frT } from "./translators.fixtures";
import {
  canAssignDecisions,
  canDecideCases,
  canHandleIncidents,
  canOverrideDecisions,
  canReleaseDecision,
  canSeeWork,
  chooseWorkTab,
  decisionActions,
  problemEventLabel,
  problemRepairLink,
  readableEvidence,
  workHref,
  workTabLabel,
  workTabs,
  workTotal,
} from "./work";

const admin = canFrom(shippedRoles.admin);
const operator = canFrom(shippedRoles.operator);
const reviewer = canFrom(shippedRoles.reviewer);
const viewer = canFrom(shippedRoles.viewer);
const nobody = canFrom(undefined);

const summary = (decisions: number, problems: number) => ({
  decisions: { open: decisions },
  problems: { open: problems },
});

describe("work tab choice", () => {
  it("opens the tab named in the URL", () => {
    expect(chooseWorkTab("problems", summary(4, 0))).toBe("problems");
    expect(chooseWorkTab("decisions", summary(0, 3))).toBe("decisions");
  });

  it("defaults to decisions", () => {
    expect(chooseWorkTab(null)).toBe("decisions");
    expect(chooseWorkTab(null, summary(2, 5))).toBe("decisions");
    expect(chooseWorkTab(null, summary(0, 0))).toBe("decisions");
    expect(chooseWorkTab("autre", summary(1, 1))).toBe("decisions");
  });

  it("opens problems when nothing is left to decide", () => {
    expect(chooseWorkTab(null, summary(0, 2))).toBe("problems");
    expect(chooseWorkTab("", summary(0, 1))).toBe("problems");
  });

  it("adds both queues for the menu badge", () => {
    expect(workTotal(summary(2, 3))).toBe(5);
    expect(workTotal(undefined)).toBe(0);
  });
});

describe("work links", () => {
  it("keeps the other query parameters and replaces the tab", () => {
    expect(workHref("problems")).toBe("/work?tab=problems");
    expect(workHref("decisions", { q: "FAC-12", tab: "problems" })).toBe(
      "/work?tab=decisions&q=FAC-12",
    );
    expect(workHref("problems", { a: ["1", "2"], b: undefined })).toBe(
      "/work?tab=problems&a=1&a=2",
    );
    expect(
      workHref("problems", new URLSearchParams("tab=decisions&q=atlas")),
    ).toBe("/work?tab=problems&q=atlas");
  });
});

describe("visibility by permission", () => {
  it("shows a single « À traiter » entry to who may see the work", () => {
    const entries = navigation.flatMap((group) => group.items);
    expect(entries.filter((item) => item.href === "/work")).toHaveLength(1);
    expect(
      entries.some((item) => ["/reviews", "/exceptions"].includes(item.href)),
    ).toBe(false);
    for (const can of [admin, operator, reviewer]) {
      expect(canSeeWork(can)).toBe(true);
      expect(
        visibleNavigation(can)
          .flatMap((group) => group.items)
          .some((item) => item.href === "/work" && item.id === "work"),
      ).toBe(true);
    }
    expect(canSeeWork(viewer)).toBe(false);
    expect(canSeeWork(nobody)).toBe(false);
    // Whoever holds no right still reaches the page where they change their password.
    expect(
      visibleNavigation(nobody)
        .flatMap((group) => group.items)
        .map((item) => item.href),
    ).toEqual(["/settings"]);
    expect(
      visibleNavigation(viewer)
        .flatMap((group) => group.items)
        .some((item) => item.href === "/work"),
    ).toBe(false);
  });

  it("follows the server for « Décider » and « Prendre en charge »", () => {
    expect(
      decisionActions(frT, {
        status: "open",
        can_decide: false,
        can_claim: true,
      }),
    ).toEqual({ decide: false, claim: true });
    expect(
      decisionActions(frT, {
        status: "in_progress",
        can_decide: true,
        can_claim: false,
      }),
    ).toEqual({ decide: true, claim: false });
    // Flags missing from the response never open an action.
    expect(decisionActions(frT, { status: "open" }).decide).toBe(false);
    expect(decisionActions(frT, { status: "open" }).claim).toBe(false);
  });

  it("says who decides when the user can do neither", () => {
    expect(
      decisionActions(frT, {
        status: "open",
        can_decide: false,
        can_claim: false,
        assigned_name: "Virginie Morel",
      }).hint,
    ).toBe("La décision revient à Virginie Morel.");
    expect(
      decisionActions(frT, {
        status: "open",
        can_decide: false,
        can_claim: false,
      }).hint,
    ).toBe("La décision revient à une personne autorisée à décider.");
    expect(
      decisionActions(frT, {
        status: "resolved",
        can_decide: true,
        can_claim: true,
      }),
    ).toEqual({ decide: false, claim: false });
  });

  it("lets administrators and operators hand a decision to someone", () => {
    expect(canAssignDecisions(admin)).toBe(true);
    expect(canAssignDecisions(operator)).toBe(true);
    expect(canAssignDecisions(reviewer)).toBe(false);
    expect(canAssignDecisions(viewer)).toBe(false);
    expect(canAssignDecisions(canFrom(["decisions.assign"]))).toBe(true);
  });

  it("links a problem to an administration page only when that page is open", () => {
    expect(problemRepairLink(frT, "sync_error", admin)?.href).toBe(
      "/mailboxes",
    );
    expect(problemRepairLink(frT, "credential_expiring", admin)?.href).toBe(
      "/settings",
    );
    expect(problemRepairLink(frT, "sync_error", operator)).toBeNull();
    expect(problemRepairLink(frT, "credential_expiring", reviewer)).toBeNull();
    expect(problemRepairLink(frT, "unreadable_document", admin)).toBeNull();
    const mailboxes = canFrom(["mailboxes.manage"]);
    expect(problemRepairLink(frT, "sync_error", mailboxes)?.href).toBe(
      "/mailboxes",
    );
    expect(problemRepairLink(frT, "credential_expiring", mailboxes)).toBeNull();
  });
});

describe("decisions: who decides, who gives back", () => {
  it("never lets an operator decide", () => {
    expect(canDecideCases(operator)).toBe(false);
    expect(canDecideCases(viewer)).toBe(false);
    expect(canDecideCases(reviewer)).toBe(true);
    expect(canDecideCases(admin)).toBe(true);
  });

  it("needs both rights to act on someone else’s decision", () => {
    expect(canOverrideDecisions(admin)).toBe(true);
    expect(canOverrideDecisions(reviewer)).toBe(false);
    expect(canOverrideDecisions(operator)).toBe(false);
    expect(
      canOverrideDecisions(canFrom(["decisions.override", "decisions.decide"])),
    ).toBe(true);
  });

  it("opens the actions on a problem with one right", () => {
    expect(canHandleIncidents(admin)).toBe(true);
    expect(canHandleIncidents(operator)).toBe(true);
    expect(canHandleIncidents(reviewer)).toBe(true);
    expect(canHandleIncidents(viewer)).toBe(false);
    expect(canHandleIncidents(canFrom(["work.view"]))).toBe(false);
  });

  it("offers « Rendre » to the person in charge, and to an administrator", () => {
    const mine = { status: "in_progress", can_decide: true };
    const theirs = { status: "in_progress", can_decide: false };
    expect(canReleaseDecision(mine, reviewer)).toBe(true);
    expect(canReleaseDecision(theirs, reviewer)).toBe(false);
    expect(canReleaseDecision(theirs, admin)).toBe(true);
    expect(canReleaseDecision(mine, operator)).toBe(false);
    expect(canReleaseDecision({ status: "open" }, admin)).toBe(false);
    expect(
      canReleaseDecision({ status: "resolved", can_decide: true }, admin),
    ).toBe(false);
  });
});

describe("problem wording", () => {
  it("turns history codes into plain French", () => {
    expect(problemEventLabel(frT, "exception_locked", "x")).toBe(
      "Pris en charge",
    );
    expect(problemEventLabel(frT, "exception_resolved", "x")).toBe(
      "Marqué comme réglé",
    );
    expect(problemEventLabel(frT, "exception_commented", "x")).toBe(
      "Commentaire ajouté",
    );
    expect(problemEventLabel(frT, "autre_code", "Phrase du serveur")).toBe(
      "Phrase du serveur",
    );
  });

  it("hides internal names from the evidence and rewords thresholds", () => {
    expect(
      readableEvidence(frT, [
        { label: "Contrôle", value: "Format de l’IBAN" },
        { label: "Règle", value: "format:iban" },
        { label: "Type de champ", value: "iban" },
        { label: "Valeur", value: "rib_holder_company_match" },
        { label: "Seuil de revue humaine", value: "60 %" },
        { label: "Pièces concernées · Règle", value: "x" },
        { label: "Confiance", value: 0.4 },
        { label: "État", value: "" },
        { label: "Infecté", value: false },
      ]),
    ).toEqual([
      { label: "Contrôle", value: "Format de l’IBAN" },
      {
        label: "Certitude en dessous de laquelle une personne doit vérifier",
        value: "60 %",
      },
      { label: "Certitude de la lecture", value: "0.4" },
      { label: "Infecté", value: "Non" },
    ]);
    expect(readableEvidence(frT, undefined)).toEqual([]);
  });

  it("names the tabs and the repair links in French", () => {
    expect(workTabs.map((tab) => workTabLabel(frT, tab))).toEqual([
      "Décisions à prendre",
      "Problèmes à régler",
    ]);
    expect(problemRepairLink(frT, "sync_error", admin)?.label).toBe(
      "Ouvrir les boîtes e-mail",
    );
    expect(problemRepairLink(frT, "credential_expiring", admin)?.label).toBe(
      "Ouvrir les paramètres",
    );
    expect(problemEventLabel(frT, "exception_unlocked", "x")).toBe(
      "Rendu, plus personne ne s’en occupe",
    );
  });

  it("says the same in English, and keeps what the server wrote", () => {
    expect(workTabLabel(enT, "decisions")).toBe("Decisions to make");
    expect(problemEventLabel(enT, "exception_resolved", "x")).toBe(
      "Marked as fixed",
    );
    expect(problemEventLabel(enT, "autre_code", "Phrase du serveur")).toBe(
      "Phrase du serveur",
    );
    expect(
      decisionActions(enT, { status: "open", assigned_name: "Virginie Morel" })
        .hint,
    ).toBe("The decision is up to Virginie Morel.");
    expect(
      readableEvidence(enT, [
        { label: "Contrôle", value: "Format de l’IBAN" },
        { label: "Règle", value: "format:iban" },
        { label: "Confiance", value: 0.4 },
        { label: "Infecté", value: false },
      ]),
    ).toEqual([
      { label: "Contrôle", value: "Format de l’IBAN" },
      { label: "Reading certainty", value: "0.4" },
      { label: "Infecté", value: "No" },
    ]);
  });
});
