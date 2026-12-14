const VIEWER_ALLOWLIST_ENV = 'SYNTHETIC_PROFILE_VIEWER_USER_IDS';
export const SYNTHETIC_DISCOVERY_QA_BATCH_ID = 'chocolate-discovery-60-v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Reads the server-only allowlist at call time so configuration changes take
 * effect without relying on a client-supplied flag or viewer identifier.
 * Missing configuration fails closed: no account may view synthetic profiles.
 */
function authorizedViewerIds(): ReadonlySet<string> {
  const configured = process.env[VIEWER_ALLOWLIST_ENV]?.trim();
  if (!configured) return new Set();

  const ids = configured.split(',').map(value => value.trim()).filter(Boolean);
  if (!ids.length || ids.some(id => !UUID_PATTERN.test(id))) return new Set();
  return new Set(ids.map(id => id.toLowerCase()));
}

export function isAuthorizedSyntheticProfileViewer(userId: string): boolean {
  return UUID_PATTERN.test(userId) && authorizedViewerIds().has(userId.toLowerCase());
}

export function mayViewProfile(viewerId: string, targetIsSynthetic: boolean): boolean {
  return !targetIsSynthetic || isAuthorizedSyntheticProfileViewer(viewerId);
}

/**
 * Discovery-only age-interview exception for one imported QA batch. Caller must
 * pass the target's server-loaded synthetic marker and batch ID. This does not
 * alter verification state or interaction permissions.
 */
export function mayUseSyntheticBatchDiscoveryQaException(
  viewerId: string,
  targetIsSynthetic: boolean,
  targetBatchId: string | null | undefined,
): boolean {
  return targetIsSynthetic === true
    && targetBatchId === SYNTHETIC_DISCOVERY_QA_BATCH_ID
    && isAuthorizedSyntheticProfileViewer(viewerId);
}

/** Interaction permission is deliberately the same narrow server-side allowlist. */
export function isAuthorizedSyntheticProfileInteractor(userId: string): boolean {
  return isAuthorizedSyntheticProfileViewer(userId);
}

export function mayInteractWithSyntheticProfile(actorId: string, targetIsSynthetic: boolean): boolean {
  return !targetIsSynthetic || isAuthorizedSyntheticProfileInteractor(actorId);
}
