const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A preview's result is `{ dryRun, request, response, warnings }` (services/ops shared-ops.ts).
export const previewWarnings = (result: unknown): string[] =>
  isRecord(result) && Array.isArray(result.warnings)
    ? result.warnings.filter((warning): warning is string => typeof warning === 'string')
    : [];

// The ids a recipe returns, for use in the next recipe (a rescue id for create-pets, say).
export const findIds = (result: unknown): Array<[string, string]> =>
  isRecord(result)
    ? Object.entries(result).flatMap(([key, value]) =>
        key.endsWith('Id') && typeof value === 'string' && value !== '' ? [[key, value]] : []
      )
    : [];
