import type { components } from "@/lib/api-schema";

export type Sender = components["schemas"]["SenderOut"];
export type SenderBody = components["schemas"]["SenderIn"];

/** What the form holds: text as typed, the port included. */
export type SenderForm = {
  host: string;
  port: string;
  security: Sender["security"];
  username: string;
  password: string;
  from_address: string;
  from_name: string;
};

/** The form of a saved account. The password is never part of it: the API never sends it. */
export function formOf(sender: Sender): SenderForm {
  return {
    host: sender.host,
    port: String(sender.port),
    security: sender.security,
    username: sender.username,
    password: "",
    from_address: sender.from_address,
    from_name: sender.from_name,
  };
}

/** What is sent to save. A password left empty is left out: the stored one is kept. */
export function bodyOf(form: SenderForm): SenderBody {
  return {
    host: form.host.trim(),
    port: Number(form.port),
    security: form.security,
    username: form.username.trim(),
    password: form.password || undefined,
    from_address: form.from_address.trim(),
    from_name: form.from_name.trim(),
  };
}

/** Enough is typed to save: a server, a port that exists, an address to write from. */
export function complete(form: SenderForm): boolean {
  const port = Number(form.port);
  return (
    form.host.trim().length > 0 &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.from_address.trim())
  );
}

/** The form differs from what is saved: a trial would not try what is on screen. */
export function changed(form: SenderForm, sender: Sender): boolean {
  const saved = formOf(sender);
  return (Object.keys(saved) as (keyof SenderForm)[]).some(
    (key) => form[key].trim() !== saved[key],
  );
}

const USUAL_PORT: Partial<Record<Sender["security"], string>> = {
  ssl: "465",
  starttls: "587",
};

/** Another security chosen: its usual port follows, unless a port of one's own was typed. */
export function withSecurity(
  form: SenderForm,
  security: Sender["security"],
): SenderForm {
  const usual = Object.values(USUAL_PORT);
  const follows = form.port.trim() === "" || usual.includes(form.port.trim());
  return {
    ...form,
    security,
    port: follows ? (USUAL_PORT[security] ?? form.port) : form.port,
  };
}
