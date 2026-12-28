import { describe, expect, it } from "vitest";

import {
  bodyOf,
  changed,
  complete,
  formOf,
  withSecurity,
  type Sender,
  domainOf,
  knownBy,
  serviceOf,
  withProvider,
  passwordAgain,
  restored,
  savedView,
  stillOf,
  wellFormed,
  withService,
  type View,
  type Provider,
  type SenderForm,
} from "./sender";

const saved: Sender = {
  configured: true,
  host: "smtp.example.fr",
  port: 587,
  security: "starttls",
  username: "mailpilot",
  has_password: true,
  verified: true,
  from_address: "mailpilot@example.fr",
  from_name: "MailPilot",
};

describe("the form of the application's sending address", () => {
  it("never shows a password, even when one is stored", () => {
    expect(formOf(saved).password).toBe("");
  });

  it("leaves the password out when none is typed, so the stored one is kept", () => {
    expect(bodyOf(formOf(saved))).not.toHaveProperty("password", "");
    expect(bodyOf(formOf(saved)).password).toBeUndefined();
    expect(bodyOf({ ...formOf(saved), password: "nouveau" }).password).toBe(
      "nouveau",
    );
  });

  it("sends the port as a number and trims what was typed around", () => {
    const body = bodyOf({
      ...formOf(saved),
      host: " smtp.example.fr ",
      port: "465",
    });
    expect(body.host).toBe("smtp.example.fr");
    expect(body.port).toBe(465);
  });

  it("can be saved only with a server, a real port and an address", () => {
    const form = formOf(saved);
    expect(complete(form)).toBe(true);
    expect(complete({ ...form, host: "  " })).toBe(false);
    expect(complete({ ...form, port: "0" })).toBe(false);
    expect(complete({ ...form, port: "70000" })).toBe(false);
    expect(complete({ ...form, port: "58.7" })).toBe(false);
    expect(complete({ ...form, from_address: "mailpilot" })).toBe(false);
  });

  it("moves the port with the security, unless a port of one's own was typed", () => {
    const form = formOf(saved);
    expect(withSecurity(form, "ssl").port).toBe("465");
    expect(withSecurity({ ...form, port: "465" }, "starttls").port).toBe("587");
    expect(withSecurity({ ...form, port: "2525" }, "ssl").port).toBe("2525");
    expect(withSecurity(form, "auto").port).toBe("587");
  });

  it("knows when what is on screen is not what is saved", () => {
    const form = formOf(saved);
    expect(changed(form, saved)).toBe(false);
    expect(changed({ ...form, port: "465" }, saved)).toBe(true);
    expect(changed({ ...form, password: "nouveau" }, saved)).toBe(true);
  });
});

const GMAIL = {
  id: "gmail",
  label: "Gmail",
  domains: ["gmail.com", "googlemail.com"],
  smtp_host: "smtp.gmail.com",
  smtp_port: 465,
  smtp_security: "ssl",
} as Provider;
const MAILPIT = { ...GMAIL, id: "mailpit", domains: [], smtp_host: "mailpit" };
const CUSTOM = { ...GMAIL, id: "custom", domains: [], smtp_host: "" };
const TYPED: SenderForm = {
  host: "",
  port: "587",
  security: "auto",
  username: "",
  password: "typed",
  from_address: " Facturation@Gmail.com ",
  from_name: "Martin SAS",
};

describe("the sending account set from its address alone", () => {
  it("reads the domain of an address, and nothing from half an address", () => {
    expect(domainOf(" Facturation@Gmail.com ")).toBe("gmail.com");
    expect(domainOf("facturation@")).toBeNull();
    expect(domainOf("facturation@gmail")).toBeNull();
    expect(domainOf("facturation")).toBeNull();
  });

  it("finds the service by the domain, and no service for a company's own", () => {
    expect(knownBy([CUSTOM, GMAIL], "googlemail.com")).toBe(GMAIL);
    expect(knownBy([CUSTOM, GMAIL], "martin-sas.example")).toBeUndefined();
  });

  it("fills the server from the service, the address as the identifier", () => {
    expect(withProvider(TYPED, GMAIL)).toEqual({
      ...TYPED,
      host: "smtp.gmail.com",
      port: "465",
      security: "ssl",
      username: "facturation@gmail.com",
    });
    // What was typed stays: the password and the name are not the service's.
    expect(withProvider(TYPED, GMAIL).password).toBe("typed");
  });

  it("signs in as nobody on the examples' mail server", () => {
    expect(withProvider(TYPED, MAILPIT).username).toBe("");
  });

  it("finds back the service of a saved account by its server", () => {
    expect(serviceOf([CUSTOM, GMAIL], "SMTP.gmail.com")).toBe(GMAIL);
    // « Another service » has no server of its own: it is never the one found.
    expect(serviceOf([CUSTOM, GMAIL], "")).toBeUndefined();
    expect(
      serviceOf([CUSTOM, GMAIL], "smtp.martin-sas.example"),
    ).toBeUndefined();
  });
});

const ON_GMAIL: Sender = {
  ...saved,
  host: "smtp.gmail.com",
  port: 465,
  security: "ssl",
  username: "facturation@gmail.com",
  from_address: "facturation@gmail.com",
};
const NONE: Sender = {
  ...saved,
  configured: false,
  host: "",
  username: "",
  has_password: false,
  from_address: "",
};
const ALL = [CUSTOM, GMAIL];

describe("what the card shows and hides of the server", () => {
  it("hides the server a service explains, shows the one nothing explains", () => {
    expect(savedView(ON_GMAIL, ALL)).toMatchObject({
      service: GMAIL,
      byHand: false,
    });
    expect(savedView(saved, ALL)).toMatchObject({
      service: undefined,
      byHand: true,
    });
    // Nothing saved yet: nothing to show before an address is typed.
    expect(savedView(NONE, ALL).byHand).toBe(false);
  });

  it("shows the server when one signs in as somebody else, or services are unread", () => {
    const alias = { ...ON_GMAIL, username: "compte-principal@gmail.com" };
    expect(savedView(alias, ALL).byHand).toBe(true);
    expect(savedView(NONE, undefined, true).byHand).toBe(true);
  });

  it("fills and hides the server of a recognised address", () => {
    const view: View = { form: TYPED, byHand: false };
    expect(withService(view, GMAIL)).toEqual({
      form: withProvider(TYPED, GMAIL),
      service: GMAIL,
      byHand: false,
    });
  });

  it("empties what a service had filled when the next address has none", () => {
    const filled = withService({ form: TYPED, byHand: false }, GMAIL);
    const after = withService(filled, undefined);
    // Its port and its security go with it: they were that service's, not this one's.
    expect(after.form).toMatchObject({
      host: "",
      port: "587",
      security: "auto",
      username: "",
    });
    expect(after).toMatchObject({ service: undefined, byHand: true });
  });

  it("never replaces nor hides a server typed by hand", () => {
    const own: View = {
      form: { ...TYPED, host: "ssl0.ovh.net", username: "moi" },
      byHand: true,
    };
    expect(withService(own, undefined)).toEqual(own);
    expect(withService(own, GMAIL)).toEqual(own);
    // Typed over what a service had filled, the server is no longer that service's.
    const filled = withService({ form: TYPED, byHand: false }, GMAIL);
    const edited = { ...filled.form, host: "relais.martin-sas.example" };
    expect(stillOf(filled.service, edited)).toBeUndefined();
    expect(stillOf(filled.service, filled.form)).toBe(GMAIL);
  });

  it("comes back to the saved server with the saved address", () => {
    const elsewhere: View = {
      form: {
        ...formOf(ON_GMAIL),
        host: "",
        username: "",
        from_name: "Compta",
        password: "typed",
      },
      byHand: true,
    };
    expect(restored(elsewhere, ON_GMAIL, ALL)).toEqual({
      form: { ...formOf(ON_GMAIL), from_name: "Compta", password: "typed" },
      service: GMAIL,
      byHand: false,
    });
  });

  it("asks for the password again when the server will have forgotten it", () => {
    const form = formOf(ON_GMAIL);
    const other = { ...form, username: "contact@gmail.com" };
    expect(passwordAgain(form, ON_GMAIL)).toBe(false);
    expect(passwordAgain(other, ON_GMAIL)).toBe(true);
    expect(
      passwordAgain({ ...form, host: "smtp.autre.example" }, ON_GMAIL),
    ).toBe(true);
    // Nothing stored, or nobody to sign in as: nothing to type again.
    expect(passwordAgain(other, { ...ON_GMAIL, has_password: false })).toBe(
      false,
    );
    expect(passwordAgain({ ...other, security: "plain" }, ON_GMAIL)).toBe(
      false,
    );
  });

  it("takes an address whose domain it cannot read for a complete one", () => {
    expect(wellFormed("contact@société.fr")).toBe(true);
    expect(domainOf("contact@société.fr")).toBeNull();
    expect(wellFormed("contact@")).toBe(false);
  });
});
