export type Readiness = "qualified" | "experimental";

export type LanguagePair = {
  source: string;
  target: string;
  preset: string;
  readiness: Readiness;
};

export type CatalogError =
  | { kind: "duplicate_pair"; source: string; target: string }
  | { kind: "conflicting_preset"; source: string; target: string }
  | { kind: "bad_code"; code: string }
  | { kind: "same_language"; code: string };

/** Pragmatic BCP-47 shape check: language[-script][-region]. */
const BCP47 = /^[a-z]{2,3}(-[A-Za-z]{4})?(-([A-Za-z]{2}|\d{3}))?$/;

export function isBcp47(code: string): boolean {
  return BCP47.test(code);
}

export function validateCatalog(rows: LanguagePair[]): CatalogError[] {
  const errors: CatalogError[] = [];
  const seen = new Map<string, string>();
  for (const r of rows) {
    for (const code of [r.source, r.target]) {
      if (!isBcp47(code)) errors.push({ kind: "bad_code", code });
    }
    if (r.source === r.target) errors.push({ kind: "same_language", code: r.source });
    const key = `${r.source}\u0000${r.target}`;
    const prev = seen.get(key);
    if (prev === undefined) seen.set(key, r.preset);
    else if (prev !== r.preset)
      errors.push({ kind: "conflicting_preset", source: r.source, target: r.target });
    else errors.push({ kind: "duplicate_pair", source: r.source, target: r.target });
  }
  return errors;
}

export function sourcesOf(rows: LanguagePair[]): string[] {
  return [...new Set(rows.map((r) => r.source))];
}

export function targetsFor(rows: LanguagePair[], source: string): string[] {
  return [...new Set(rows.filter((r) => r.source === source).map((r) => r.target))];
}

export function resolvePreset(
  rows: LanguagePair[],
  source: string,
  target: string,
): LanguagePair | undefined {
  return rows.find((r) => r.source === source && r.target === target);
}
