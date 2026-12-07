import fc from "fast-check";

/** Minimum iterations for every property-based test (Requirement 1.1). */
export const PROPERTY_NUM_RUNS = 100;

/** Default fast-check parameters for property runs. */
export const propertyConfig: fc.Parameters<unknown> = {
  numRuns: PROPERTY_NUM_RUNS,
};

/** Runs a sync property with the default config. */
export function runProperty<Ts extends unknown[]>(
  property: fc.IPropertyWithHooks<Ts>,
  overrides: fc.Parameters<Ts> = {},
): void {
  fc.assert(property, { ...(propertyConfig as fc.Parameters<Ts>), ...overrides });
}

export { fc };
