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
    wellFormed(form.from_address)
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

/** A mail service the application knows the servers of: Gmail, Outlook, OVH… */
export type Provider = components["schemas"]["MailProviderPreset"];

/** The domain of an address typed far enough to have one. */
export function domainOf(address: string): string | null {
  const domain = address.split("@")[1]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(domain) ? domain : null;
}

/** The service whose addresses end with this domain. */
export function knownBy(
  providers: Provider[],
  domain: string,
): Provider | undefined {
  return providers.find((provider) => provider.domains.includes(domain));
}

/** The service a saved account was set from, found back by its sending server. */
export function serviceOf(
  providers: Provider[],
  host: string,
): Provider | undefined {
  const name = host.trim().toLowerCase();
  return providers.find(
    (provider) =>
      provider.id !== "custom" && name !== "" && provider.smtp_host === name,
  );
}

/** The server filled from the service: the address is what one signs in with. */
export function withProvider(form: SenderForm, provider: Provider): SenderForm {
  return {
    ...form,
    host: provider.smtp_host,
    port: String(provider.smtp_port),
    security: provider.smtp_security,
    username:
      provider.id === "mailpit" ? "" : form.from_address.trim().toLowerCase(),
  };
}

/** An address complete enough to write from, whatever its domain is made of. */
export function wellFormed(address: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
}

/** What the card holds: the form, the service it was filled from, the server shown or not. */
export type View = { form: SenderForm; service?: Provider; byHand: boolean };

/**
 * The saved account as the card opens on it. Its server is shown when no service
 * explains it, when one signs in as somebody else than the address, or when the
 * services could not be read: nothing that matters stays out of sight.
 */
export function savedView(
  sender: Sender,
  providers: Provider[] | undefined,
  failed = false,
): View {
  const service = serviceOf(providers ?? [], sender.host);
  const alias =
    sender.username !== "" && sender.username !== sender.from_address;
  return {
    form: formOf(sender),
    service,
    byHand: failed || (sender.configured && (!service || alias)),
  };
}

/** Back on the saved address: its saved server, what else was typed kept. */
export function restored(
  view: View,
  sender: Sender,
  providers: Provider[],
): View {
  const saved = savedView(sender, providers);
  const { from_name, password } = view.form;
  return { ...saved, form: { ...saved.form, from_name, password } };
}

/** A server nobody filled yet: the same as on an account never set. */
const UNSET = {
  host: "",
  port: "587",
  security: "auto",
  username: "",
} as const;

/** The service kept only while the server is still its own. */
export function stillOf(
  service: Provider | undefined,
  form: SenderForm,
): Provider | undefined {
  return service?.smtp_host === form.host.trim().toLowerCase()
    ? service
    : undefined;
}

/**
 * The address has this service, or none known. A server typed by hand is never
 * replaced nor hidden; one that a service had filled goes with that service.
 */
export function withService(view: View, found: Provider | undefined): View {
  if (view.form.host.trim() !== "" && !view.service)
    return { ...view, byHand: true };
  if (found && found.id !== "custom")
    return {
      form: withProvider(view.form, found),
      service: found,
      byHand: false,
    };
  return {
    form: view.service ? { ...view.form, ...UNSET } : view.form,
    service: undefined,
    byHand: true,
  };
}

/**
 * The server forgets the stored password when the server or the identifier changes:
 * it must be typed again, and the form must not promise to keep it.
 */
export function passwordAgain(form: SenderForm, sender: Sender): boolean {
  return (
    sender.has_password &&
    form.security !== "plain" &&
    form.username.trim() !== "" &&
    (form.host.trim() !== sender.host ||
      form.username.trim() !== sender.username)
  );
}
