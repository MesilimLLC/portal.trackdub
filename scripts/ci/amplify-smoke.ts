/**
 * CI smoke checks for the Amplify backend (task 12.2). Run with `bun run ci:smoke`.
 *
 * 1. Synthesizes amplify/backend.ts (asset bundling skipped: only the
 *    CloudFormation templates are inspected).
 * 2. Fails on wildcard Allow resources, guest identities, public buckets and
 *    extra open function URLs.
 * 3. Fails on secrets in source, a missing amplify_outputs.json ignore rule,
 *    and Better Auth / legacy job calls in the Portal source.
 */
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  findGuestAccess,
  findLegacyCustomerFlow,
  findOpenFunctionUrls,
  findPublicBuckets,
  findSecrets,
  findWildcardAllows,
  gitignoreCoversOutputs,
  type Template,
} from "./amplify-checks";

const root = process.cwd();

function walk(dir: string, accept: (f: string) => boolean, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (
      ["node_modules", ".git", "dist", ".output", ".amplify", ".tanstack", ".wrangler"].includes(
        name,
      )
    )
      continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

const read = (files: string[]) =>
  Object.fromEntries(files.map((f) => [path.relative(root, f), readFileSync(f, "utf8")]));

async function synthesize(): Promise<Record<string, Template>> {
  const outdir = mkdtempSync(path.join(tmpdir(), "amplify-synth-"));
  process.env.CDK_OUTDIR = outdir;
  process.env.CDK_CONTEXT_JSON = JSON.stringify({
    "amplify-backend-namespace": "trackdub",
    "amplify-backend-name": "ci",
    "amplify-backend-type": "branch",
    "aws:cdk:bundling-stacks": [],
  });
  const mod = (await import(pathToFileURL(path.join(root, "amplify/backend.ts")).href)) as {
    backend: { stack: { node: { root: { synth: () => unknown } } } };
  };
  mod.backend.stack.node.root.synth();
  const templates: Record<string, Template> = {};
  for (const f of readdirSync(outdir)) {
    if (/template\.json$/.test(f))
      templates[f] = JSON.parse(readFileSync(path.join(outdir, f), "utf8")) as Template;
  }
  return templates;
}

async function main() {
  const failures: string[] = [];

  const templates = await synthesize();
  if (Object.keys(templates).length === 0) failures.push("ampx synth produced no templates");
  failures.push(
    ...findWildcardAllows(templates),
    ...findGuestAccess(templates),
    // The Portal bucket lives in the storage stack; Amplify's own codegen buckets are framework-managed.
    ...findPublicBuckets(
      Object.fromEntries(Object.entries(templates).filter(([name]) => /storage/i.test(name))),
    ),
    ...findOpenFunctionUrls(templates),
  );

  const sourceFiles = [
    ...walk(
      path.join(root, "src"),
      (f) => /\.(ts|tsx)$/.test(f) && !f.endsWith("schema.d.ts") && !f.endsWith("routeTree.gen.ts"),
    ),
    ...walk(path.join(root, "amplify"), (f) => f.endsWith(".ts")),
    ...walk(path.join(root, "scripts"), (f) => /\.(ts|mjs)$/.test(f)),
  ];
  const noTests = sourceFiles.filter(
    (f) => !/\.test\.tsx?$/.test(f) && !f.includes("amplify-checks"),
  );
  failures.push(...findSecrets(read(noTests)));
  failures.push(
    ...findLegacyCustomerFlow(
      read(
        walk(
          path.join(root, "src"),
          (f) =>
            /\.(ts|tsx)$/.test(f) && !f.endsWith("schema.d.ts") && !f.endsWith("routeTree.gen.ts"),
        ),
      ),
    ),
  );

  if (!gitignoreCoversOutputs(readFileSync(path.join(root, ".gitignore"), "utf8"))) {
    failures.push(".gitignore does not ignore amplify_outputs.json");
  }

  if (failures.length > 0) {
    console.error(`Amplify smoke checks failed:\n${failures.map((f) => ` - ${f}`).join("\n")}`);
    process.exit(1);
  }
  console.log(
    `Amplify smoke checks passed (${Object.keys(templates).length} templates inspected).`,
  );
}

void main();
