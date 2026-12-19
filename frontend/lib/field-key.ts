/** "N° de TVA intracommunautaire" → "n_de_tva_intracommunautaire": the identifier the API uses. */
export function fieldKey(label: string, taken: string[] = []): string {
  const base =
    label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "champ_$1")
      .slice(0, 60)
      .replace(/_+$/, "") || "";
  if (!base) return "";
  let key = base;
  for (let index = 2; taken.includes(key); index += 1) key = `${base}_${index}`;
  return key;
}
