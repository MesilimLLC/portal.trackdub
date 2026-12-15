import { useQuery } from "@tanstack/react-query";
import {
  getDataClient,
  mapLanguagePairs,
  unwrap,
  type Language,
  type LanguagePairRecord,
} from "@/api/amplify-client";

export type { Language };

export const languageKeys = {
  all: ["languages"] as const,
};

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
