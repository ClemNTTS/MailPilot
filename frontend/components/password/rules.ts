/** Why a new password cannot be sent yet, in the order the person can fix it. */
export type PasswordProblem = "tooShort" | "obvious" | "mismatch" | null;

export const MIN_LENGTH = 12;

/** As the server compares: without case, accents, spaces or punctuation. */
function plain(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * The same rules as the server, said before sending: twelve characters, not one's name
 * or address, typed twice the same. The server still decides.
 */
export function passwordProblem(
  password: string,
  confirmation: string,
  about: { email?: string; name?: string } = {},
): PasswordProblem {
  if (password.length < MIN_LENGTH) return "tooShort";
  const typed = plain(password);
  const known = [about.email, about.email?.split("@")[0], about.name].flatMap(
    (value) => (value && plain(value) ? [plain(value)] : []),
  );
  if (known.includes(typed)) return "obvious";
  if (password !== confirmation) return "mismatch";
  return null;
}
