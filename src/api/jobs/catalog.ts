import { useQuery } from "@tanstack/react-query";
import { sourcesOf, targetsFor, type LanguagePair } from "../../../amplify/shared/catalog";
import { dataClient, JobsApiError } from "./client";

export const catalogKey = ["language-catalog"] as const;

async function loadCatalog(): Promise<LanguagePair[]> {
  const out: LanguagePair[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await dataClient().models.LanguagePair.list({ limit: 200, nextToken });
    if (res.errors?.length)
      throw new JobsApiError("request_failed", "Could not load the language list.");
    for (const r of res.data) {
      out.push({
        source: r.source,
        target: r.target,
        preset: r.preset,
        readiness: r.readiness ?? "experimental",
      });
    }
    nextToken = res.nextToken;
  } while (nextToken);
  return out;
}

export function useCatalog() {
  return useQuery({ queryKey: catalogKey, queryFn: loadCatalog, staleTime: 5 * 60_000 });
}

/** Language display name in the viewer's locale, falling back to the BCP-47 code. */
export function languageName(
  code: string,
  locales: readonly string[] = navigator.languages ?? ["en"],
): string {
  try {
    return new Intl.DisplayNames([...locales, "en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export type LanguageOption = { code: string; name: string };

const byName = (a: LanguageOption, b: LanguageOption) => a.name.localeCompare(b.name);

export function sourceOptions(rows: LanguagePair[]): LanguageOption[] {
  return sourcesOf(rows)
    .map((code) => ({ code, name: languageName(code) }))
    .sort(byName);
}

export function targetOptions(rows: LanguagePair[], source: string): LanguageOption[] {
  return targetsFor(rows, source)
    .map((code) => ({ code, name: languageName(code) }))
    .sort(byName);
}

export const EXPERIMENTAL_NOTE =
  "Experimental: audio quality is not verified for this language pair.";
