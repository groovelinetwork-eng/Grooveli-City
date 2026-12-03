/**
 * Data modes. `mock` = deterministic synthetic fixtures for local development
 * and visual testing; `api` = real backend responses. There is no automatic
 * fallback between them, and production deployments must choose explicitly.
 */
export type DataMode = 'mock' | 'api';

export const DATA_MODES: readonly DataMode[] = ['mock', 'api'];

export class DataModeConfigError extends Error {
  override readonly name = 'DataModeConfigError';
}

export interface DataModeOptions {
  /** Environment variable name, used in error messages. */
  source: string;
  /** True for production deployments: an unset value is an error instead of `mock`. */
  requireExplicit?: boolean;
}

export function parseDataMode(raw: string | undefined | null, opts: DataModeOptions): DataMode {
  const v = raw?.trim();
  if (!v) {
    if (opts.requireExplicit) {
      throw new DataModeConfigError(
        `${opts.source} must be set explicitly ("mock" or "api") for production deployments, so mock data is never shown by accident.`,
      );
    }
    return 'mock';
  }
  if (v !== 'mock' && v !== 'api') throw new DataModeConfigError(`Invalid ${opts.source} "${v}": expected "mock" or "api".`);
  return v;
}

/** Positive integer from an env string, else the fallback. */
export function parsePositiveInt(raw: string | undefined | null, fallback: number, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}
