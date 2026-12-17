import { useQuery } from "@tanstack/react-query";
import {
  getDataClient,
  mapLanguagePairs,
  unwrap,
  type Language,
  type LanguagePairRecord,
} from "@/api/amplify-client";

import type { LanguagePair } from "@/lib/shared-rules";

export type { Language };

export const languageKeys = {
  all: ["languages"] as const,
};

export const languagePairKeys = {
  all: ["language-pairs"] as const,
};

/** The authenticated LanguagePair catalog, with readiness per pair. */
export function useLanguagePairs() {
  return useQuery({
    queryKey: languagePairKeys.all,
    queryFn: async (): Promise<LanguagePair[]> => {
      const result = await getDataClient().models.LanguagePair.list({ limit: 1000 });
      const records = unwrap<LanguagePairRecord[]>(result, "Failed to load languages.");
      return records.map((r) => ({
        source: r.source,
        target: r.target,
        preset: r.preset,
        readiness: r.readiness === "qualified" ? "qualified" : "experimental",
      }));
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}

/** Locale display name for a BCP-47 code, falling back to the code itself. */
export function languageDisplayName(code: string): string {
  try {
    return new Intl.DisplayNames(undefined, { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Languages are derived from the authenticated LanguagePair catalog. */
export function useLanguages() {
  return useQuery({
    queryKey: languageKeys.all,
    queryFn: async (): Promise<Language[]> => {
      const result = await getDataClient().models.LanguagePair.list({ limit: 1000 });
      const records = unwrap<LanguagePairRecord[]>(result, "Failed to load languages.");
      return mapLanguagePairs(records);
    },
    staleTime: 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });
}
