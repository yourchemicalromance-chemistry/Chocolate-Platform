import { afterEach, describe, expect, it } from 'vitest';
import {
  isAuthorizedSyntheticProfileInteractor,
  isAuthorizedSyntheticProfileViewer,
  mayInteractWithSyntheticProfile,
  mayUseSyntheticBatchDiscoveryQaException,
  mayViewProfile,
  SYNTHETIC_DISCOVERY_QA_BATCH_ID,
} from './synthetic-profile-authorization.js';

const designatedViewerId = '00000000-0000-4000-8000-000000000001';

afterEach(() => { delete process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS; });

describe('synthetic profile authorization', () => {
  it('authorizes exactly the configured existing account to view synthetic profiles', () => {
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = designatedViewerId;
    expect(isAuthorizedSyntheticProfileViewer(designatedViewerId)).toBe(true);
    expect(isAuthorizedSyntheticProfileViewer('another-genuine-user')).toBe(false);
    expect(isAuthorizedSyntheticProfileViewer('')).toBe(false);
  });

  it('keeps genuine profiles visible regardless of the viewer allowlist', () => {
    expect(mayViewProfile('another-genuine-user', false)).toBe(true);
  });

  it('hides synthetic profiles from every non-allowlisted viewer', () => {
    expect(mayViewProfile('another-genuine-user', true)).toBe(false);
  });

  it('allows the designated viewer to view synthetic profiles', () => {
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = designatedViewerId;
    expect(mayViewProfile(designatedViewerId, true)).toBe(true);
  });

  it('uses the same restricted server-side allowlist for synthetic interactions', () => {
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = designatedViewerId;
    expect(isAuthorizedSyntheticProfileInteractor(designatedViewerId)).toBe(true);
    expect(mayInteractWithSyntheticProfile(designatedViewerId, true)).toBe(true);
    expect(mayInteractWithSyntheticProfile('another-genuine-user', true)).toBe(false);
    expect(mayInteractWithSyntheticProfile('another-genuine-user', false)).toBe(true);
  });

  it('fails closed when the allowlist is missing or malformed', () => {
    expect(isAuthorizedSyntheticProfileViewer(designatedViewerId)).toBe(false);
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = 'not-a-uuid';
    expect(isAuthorizedSyntheticProfileViewer(designatedViewerId)).toBe(false);
    expect(mayUseSyntheticBatchDiscoveryQaException(designatedViewerId, true, SYNTHETIC_DISCOVERY_QA_BATCH_ID)).toBe(false);
  });

  it('grants the age-interview discovery exception only to the allowlisted viewer and exact synthetic batch', () => {
    process.env.SYNTHETIC_PROFILE_VIEWER_USER_IDS = designatedViewerId;
    expect(mayUseSyntheticBatchDiscoveryQaException(designatedViewerId, true, SYNTHETIC_DISCOVERY_QA_BATCH_ID)).toBe(true);
    expect(mayUseSyntheticBatchDiscoveryQaException('another-genuine-user', true, SYNTHETIC_DISCOVERY_QA_BATCH_ID)).toBe(false);
    expect(mayUseSyntheticBatchDiscoveryQaException(designatedViewerId, true, 'another-batch')).toBe(false);
    expect(mayUseSyntheticBatchDiscoveryQaException(designatedViewerId, false, SYNTHETIC_DISCOVERY_QA_BATCH_ID)).toBe(false);
    expect(mayUseSyntheticBatchDiscoveryQaException(designatedViewerId, true, null)).toBe(false);
  });
});
