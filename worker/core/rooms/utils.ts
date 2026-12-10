import { normalizeDisplayName } from "../../../src/shared/rest";

export function normalizeName(value: string): string {
  return normalizeDisplayName(value).slice(0, 40);
}

export function uniqueName(name: string, existingNames: string[]): string {
  if (
    !existingNames.some(
      (existing) => existing.toLocaleLowerCase() === name.toLocaleLowerCase(),
    )
  ) {
    return name;
  }

  let suffix = 2;
  while (
    existingNames.some(
      (existing) =>
        existing.toLocaleLowerCase() ===
        `${name} ${suffix}`.toLocaleLowerCase(),
    )
  ) {
    suffix += 1;
  }

  const suffixText = ` ${suffix}`;
  return `${name.slice(0, 40 - suffixText.length).trimEnd()}${suffixText}`;
}
