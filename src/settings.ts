/**
 * Effective install settings and feature flags.
 *
 * The platform offers no install-settings reader to an extension yet, so the
 * spec default applies and no request value is read: a caller decides the
 * install's configuration, so settings are never taken from a request body.
 * Handlers receive these through
 * HandlerDeps.settings, which a test may override.
 *
 * Defaults: functional specification section 14 (Feature flags).
 */

export interface PdlSettings {
  /** Emit extension.people-data-labs.api.called per outbound call. */
  readonly audit_api_calls_enabled: boolean;
  /** Enable the bulk enrichment endpoint. */
  readonly bulk_enrichment_enabled: boolean;
  /** Enable Person Search + Company Search. */
  readonly search_enabled: boolean;
  /** Default min_likelihood for person enrichment (0-10). */
  readonly default_person_min_likelihood: number;
  /** Enrichment cache TTL in hours; 0 disables the cache. */
  readonly enrichment_cache_ttl_hours: number;
}

/** Spec defaults. */
export const SPEC_DEFAULT_SETTINGS: PdlSettings = Object.freeze({
  audit_api_calls_enabled: false,
  bulk_enrichment_enabled: true,
  search_enabled: false,
  default_person_min_likelihood: 6,
  enrichment_cache_ttl_hours: 168,
});

/** The effective settings: the spec defaults, with an optional (test) override. */
export function effectiveSettings(override?: Partial<PdlSettings>): PdlSettings {
  return { ...SPEC_DEFAULT_SETTINGS, ...override };
}
