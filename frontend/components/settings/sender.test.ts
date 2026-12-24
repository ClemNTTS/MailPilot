import { describe, expect, it } from "vitest";

import {
  bodyOf,
  changed,
  complete,
  formOf,
  withSecurity,
  type Sender,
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
