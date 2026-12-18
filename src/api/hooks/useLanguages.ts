import { useQuery } from "@tanstack/react-query";
import {
  getDataClient,
  listAllPages,
  mapLanguagePairs,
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

async function listAllLanguagePairs(): Promise<LanguagePairRecord[]> {
  return listAllPages<LanguagePairRecord>(
    (nextToken) => getDataClient().models.LanguagePair.list({ limit: 1000, nextToken }),
    "Failed to load languages.",
  );
}

/** The authenticated LanguagePair catalog, with readiness per pair. */
export function useLanguagePairs() {
  return useQuery({
    queryKey: languagePairKeys.all,
    queryFn: async (): Promise<LanguagePair[]> => {
      const records = await listAllLanguagePairs();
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
      const records = await listAllLanguagePairs();
      return mapLanguagePairs(records);
    },
    staleTime: 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });
}
