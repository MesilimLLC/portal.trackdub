import axe from "axe-core";

/**
 * Runs axe-core against a rendered container using the WCAG 2.0/2.1 A and AA
 * rule sets. `color-contrast` is skipped because jsdom has no layout engine to
 * compute rendered colors.
 */
export async function wcagViolations(container: Element): Promise<string[]> {
  const results = await axe.run(container, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  return results.violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`,
  );
}
