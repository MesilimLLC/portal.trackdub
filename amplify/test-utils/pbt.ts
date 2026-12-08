import fc from "fast-check";

/** Minimum iterations for every property test in this feature. */
export const PBT_RUNS = 100;

/** Run a property with at least 100 iterations. */
export function runProperty<T extends unknown[]>(
  property: fc.IPropertyWithHooks<T>,
  params: fc.Parameters<T> = {},
): void {
  fc.assert(property, { numRuns: PBT_RUNS, ...params });
}

export { fc };
