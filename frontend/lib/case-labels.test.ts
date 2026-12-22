import { describe, expect, it } from "vitest";

import {
  attachmentStatusLabel,
  linkStatusLabel,
  priorityLabel,
  reviewStatusLabel,
  riskLabel,
  runStatusLabel,
  sandboxStepLabel,
  severityLabel,
  sourceLabel,
  stepKeys,
  stepLabel,
  triggerLabel,
  validationLabel,
  versionStatusLabel,
} from "./case-labels";
import { enT, frT } from "./translators.fixtures";

describe("case labels", () => {
  it("gives the French label and its tone", () => {
    expect(riskLabel(frT, "high")).toEqual({
      label: "Risque élevé",
      tone: "destructive",
    });
    expect(priorityLabel(frT, "normal")).toEqual({
      label: "Priorité normale",
      tone: "secondary",
    });
    expect(reviewStatusLabel(frT, "open")).toEqual({
      label: "À traiter",
      tone: "warning",
    });
    expect(runStatusLabel(frT, "waiting").label).toBe("Nouvel essai programmé");
    expect(linkStatusLabel(frT, "active").label).toBe("Actif");
    expect(attachmentStatusLabel(frT, "empty")).toEqual({
      label: "Aucun texte lisible",
      tone: "warning",
    });
    expect(severityLabel(frT, "high")).toBe("élevée");
    expect(versionStatusLabel(frT, "draft")).toBe("brouillon");
  });

  it("gives one label to the codes that mean the same", () => {
    expect(validationLabel(frT, "passed")).toEqual(
      validationLabel(frT, "pass"),
    );
    expect(validationLabel(frT, "failed")).toEqual({
      label: "Non conforme",
      tone: "destructive",
    });
    for (const key of ["email_import", "ingestion", "email"])
      expect(triggerLabel(frT, key)).toBe("Réception d’un e-mail");
    expect(triggerLabel(frT, "retry")).toBe("Relance manuelle");
    expect(sourceLabel(frT, "email_body")).toBe("Corps de l’e-mail");
    expect(sourceLabel(frT, "external_portal")).toBe("Portail externe");
  });

  it("names every step, and the sandbox's own", () => {
    expect(stepKeys).toHaveLength(14);
    for (const key of stepKeys) expect(stepLabel(frT, key)).not.toBe(key);
    expect(stepLabel(frT, "ingestion")).toBe("Réception");
    expect(sandboxStepLabel(frT, "ingestion")).toBe("Chargement de l’e-mail");
    expect(sandboxStepLabel(frT, "text_ocr")).toBe("Lecture du texte");
    expect(sandboxStepLabel(frT, "classification")).toBe("Classification");
  });

  it("shows an unknown code as it came, and a dash for none", () => {
    expect(riskLabel(frT, "extreme")).toEqual({
      label: "extreme",
      tone: "secondary",
    });
    expect(stepLabel(frT, undefined)).toBe("—");
    expect(sandboxStepLabel(frT, "nouvelle")).toBe("nouvelle");
    // A key of `Object.prototype` is not a label.
    expect(stepLabel(frT, "toString")).toBe("toString");
  });

  it("speaks English", () => {
    expect(riskLabel(enT, "high").label).toBe("High risk");
    expect(reviewStatusLabel(enT, "open").label).toBe("To do");
    expect(validationLabel(enT, "human_review").label).toBe("To review");
    expect(sourceLabel(enT, "attachment")).toBe("Attachment");
    expect(stepLabel(enT, "decision")).toBe("Decision");
  });
});
