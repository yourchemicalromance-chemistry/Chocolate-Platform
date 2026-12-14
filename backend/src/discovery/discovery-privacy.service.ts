import { createHmac } from 'node:crypto';
import { Injectable, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GENDERS } from '../profile/dto/profile-onboarding.dto.js';
import { mayUseSyntheticBatchDiscoveryQaException, mayViewProfile, SYNTHETIC_DISCOVERY_QA_BATCH_ID } from './synthetic-profile-authorization.js';

const NEIGHBOURHOOD_METERS = 3_000;

@Injectable()
export class DiscoveryPrivacyService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() { validateContactLockSecret(process.env.CONTACT_LOCK_HMAC_SECRET); }

  contactDigests(values: Array<string | null | undefined>): string[] {
    const secret = validateContactLockSecret(process.env.CONTACT_LOCK_HMAC_SECRET);
    const normalized = values.flatMap(value => normalizeContactVariants(value));
    return [...new Set(normalized.map(value => createHmac('sha256', secret).update(value).digest('hex')))];
  }

  async isUndiscoverable(userId: string): Promise<boolean> {
    const setting = await this.prisma.profilePrivacySetting.findUnique({
      where: { userId },
      select: { undiscoverableEnabled: true },
    });
    return setting?.undiscoverableEnabled ?? false;
  }

  async canAccessProfile(viewerId: string, targetId: string, selectedGenders?: readonly string[], dashboardFilterApplied = false): Promise<boolean> {
    if (selectedGenders && (selectedGenders.length > GENDERS.length || new Set(selectedGenders).size !== selectedGenders.length || selectedGenders.some(value => !GENDERS.includes(value as typeof GENDERS[number])))) return false;
    if (viewerId === targetId) {
      const owner = await this.prisma.user.findUnique({ where: { id: viewerId }, select: { isSynthetic: true } });
      return owner?.isSynthetic === false;
    }
    const blocked = await this.prisma.userBlock.findFirst({
      where: { OR: [{ blockerId: viewerId, blockedId: targetId }, { blockerId: targetId, blockedId: viewerId }] },
      select: { blockerId: true },
    });
    if (blocked) return false;
    const [viewer, target] = await Promise.all([
      this.prisma.profile.findUnique({ where: { userId: viewerId }, include: {
        interestedIn: true, owner: { select: { accountStatus: true, dateOfBirth: true, email: true, mobileNumber: true, isSynthetic: true } },
      } }),
      this.prisma.profile.findUnique({ where: { userId: targetId }, include: {
        interestedIn: true,
        owner: { select: { accountStatus: true, dateOfBirth: true, isSynthetic: true, syntheticBatchId: true, humanVerifications: {
          where: { status: 'VERIFIED', mediaAssetType: 'AGE_INTERVIEW_VIDEO', mediaProcessingStatus: 'READY' }, select: { id: true },
        } } },
        photos: { where: { asset: { type: 'PROFILE_PHOTO', processingStatus: 'READY' } }, select: { id: true }, take: 1 },
      } }),
    ]);
    if (target && !mayViewProfile(viewerId, target.owner.isSynthetic)) return false;
    const syntheticQaException = Boolean(target && mayUseSyntheticBatchDiscoveryQaException(
      viewerId, target.owner.isSynthetic, target.owner.syntheticBatchId,
    ));
    if (!viewer?.completedAt || viewer.owner.isSynthetic || viewer.owner.accountStatus !== 'ACTIVE' || !isAdult(viewer.owner.dateOfBirth) || !target?.completedAt ||
      target.owner.accountStatus !== 'ACTIVE' || !isAdult(target.owner.dateOfBirth) ||
      (!target.owner.humanVerifications.length && !syntheticQaException) || !target.photos.length || !target.displayName ||
      !areDiscoveryPreferencesCompatible(viewer.interestedIn.map(row => row.value), viewer.genderIdentity,
        target.interestedIn.map(row => row.value), target.genderIdentity, selectedGenders, dashboardFilterApplied)) return false;
    const [rows] = await this.prisma.$queryRaw<Array<{ allowed: boolean }>>`
      SELECT (
        u."accountStatus" = 'ACTIVE'
        AND p."completedAt" IS NOT NULL
        AND (
          EXISTS (SELECT 1 FROM "HumanVerification" hv WHERE hv."userId" = u."id" AND hv."status" = 'VERIFIED' AND hv."mediaAssetType" = 'AGE_INTERVIEW_VIDEO' AND hv."mediaProcessingStatus" = 'READY')
          OR (${syntheticQaException} AND u."isSynthetic" = true AND u."syntheticBatchId" = ${SYNTHETIC_DISCOVERY_QA_BATCH_ID})
        )
        AND EXISTS (SELECT 1 FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id" = pp."assetId" WHERE pp."userId" = u."id" AND ma."type" = 'PROFILE_PHOTO' AND ma."processingStatus" = 'READY')
        AND NOT COALESCE(ps."undiscoverableEnabled", false)
        AND NOT (
          COALESCE(ps."contactLockEnabled", false)
          AND EXISTS (SELECT 1 FROM "ProfileContactHash" ch WHERE ch."userId" = u."id" AND ch."digest" = ANY(${this.contactDigests([viewer.owner.email, viewer.owner.mobileNumber])}::text[]))
        )
        AND (
          NOT COALESCE(ps."areaExclusionEnabled", false)
          OR (
            EXISTS (SELECT 1 FROM "AreaExclusionZone" any_zone WHERE any_zone."userId" = u."id")
            AND viewer_loc."location" IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM "AreaExclusionZone" zone
              WHERE zone."userId" = u."id"
                AND (zone."areaLabel" IS NULL OR btrim(zone."areaLabel") = '' OR zone."location" IS NULL
                  OR ST_DWithin(zone."location", viewer_loc."location", zone."radiusKm" * 1000))
            )
          )
        )
        AND (
          NOT COALESCE(ps."neighbourhoodLockEnabled", false)
          OR (viewer_loc."location" IS NOT NULL AND target_loc."location" IS NOT NULL
            AND NOT ST_DWithin(viewer_loc."location", target_loc."location", ${NEIGHBOURHOOD_METERS}))
        )
      ) AS allowed
      FROM "User" u
      JOIN "Profile" p ON p."userId" = u."id"
      LEFT JOIN "ProfilePrivacySetting" ps ON ps."userId" = u."id"
      LEFT JOIN "ProfileGeoLocation" target_loc ON target_loc."userId" = u."id"
      LEFT JOIN LATERAL (
        SELECT ST_SetSRID(ST_MakePoint(ROUND(ST_X(gl."location"::geometry)::numeric, 2)::float8, ROUND(ST_Y(gl."location"::geometry)::numeric, 2)::float8), 4326)::geography AS "location"
        FROM "ProfileGeoLocation" gl WHERE gl."userId" = ${viewerId}::uuid AND gl."location" IS NOT NULL
      ) viewer_loc ON TRUE
      WHERE u."id" = ${targetId}::uuid
    `;
    return rows?.allowed === true;
  }

  static get neighbourhoodMeters() { return NEIGHBOURHOOD_METERS; }
}

export function normalizeContact(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? `email:${trimmed.toLowerCase()}` : '';
  const tagged = /^phone\[([a-z]{2})\]:(.+)$/i.exec(trimmed);
  const region = (tagged?.[1]?.toUpperCase() ?? 'IN') as CountryCode;
  const phoneValue = (tagged?.[2] ?? trimmed).trim();
  const parsed = parsePhoneNumberFromString(phoneValue, region);
  return parsed?.isValid() ? `phone:${parsed.number}` : '';
}

function normalizeContactVariants(raw: string | null | undefined): string[] {
  const canonical = normalizeContact(raw);
  if (!canonical) return [];
  if (canonical.startsWith('email:')) return [canonical];
  const tagged = /^phone\[([a-z]{2})\]:(.+)$/i.exec(raw!.trim());
  const rawPhone = (tagged?.[2] ?? raw!).trim();
  const parsed = parsePhoneNumberFromString(rawPhone, (tagged?.[1]?.toUpperCase() ?? 'IN') as CountryCode);
  const legacyDigits = rawPhone.replace(/[^\d+]/g, '');
  const aliases = [canonical, `phone:${legacyDigits}`];
  if (parsed?.isValid()) {
    const nationalDigits = parsed.formatNational().replace(/\D/g, '');
    aliases.push(`phone:${nationalDigits}`, `phone:${parsed.nationalNumber}`);
  }
  return [...new Set(aliases)];
}

export function validateContactLockSecret(secret: string | undefined): string {
  const weakPattern = /(replace[-_ ]?with|placeholder|example|change[-_ ]?me|your[-_ ]?secret|\b(?:development|insecure|sample|dummy)\b|^(?:test|dev|secret|password)[-_ ])/i;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32 || new Set(secret).size < 12 || weakPattern.test(secret)) {
    throw new ServiceUnavailableException('Contact Lock is not configured with a strong server secret.');
  }
  return secret;
}

export function areMeetingPreferencesCompatible(viewerPreferences: string[], viewerGender: string | null, targetPreferences: string[], targetGender: string | null): boolean {
  return preferenceMatches(viewerPreferences, targetGender) && preferenceMatches(targetPreferences, viewerGender);
}

export type EffectiveDiscoveryGenderPreference =
  | { source: 'profile'; value: readonly string[] }
  | { source: 'dashboard'; value: readonly string[] };

/** Resolves the saved meeting preference or the explicit dashboard override. */
export function resolveEffectiveDiscoveryGenderPreference(
  savedMeetingPreferences: readonly string[],
  dashboardIdentities: readonly string[] | undefined,
  dashboardFilterApplied = false,
): EffectiveDiscoveryGenderPreference {
  const identities = [...new Set(dashboardIdentities ?? [])];
  if (dashboardFilterApplied || identities.length > 0) {
    return { source: 'dashboard', value: identities.length ? identities : ['Everyone'] };
  }
  return { source: 'profile', value: [...savedMeetingPreferences] };
}

/** A dashboard override replaces only the viewer-to-candidate preference; reciprocity remains required. */
export function areDiscoveryPreferencesCompatible(
  viewerPreferences: string[],
  viewerGender: string | null,
  targetPreferences: string[],
  targetGender: string | null,
  selectedGenders?: readonly string[],
  dashboardFilterApplied = false,
  resolvedPreference?: EffectiveDiscoveryGenderPreference,
): boolean {
  const effective = resolvedPreference ?? resolveEffectiveDiscoveryGenderPreference(viewerPreferences, selectedGenders, dashboardFilterApplied);
  if (effective.source === 'profile') return areMeetingPreferencesCompatible([...effective.value], viewerGender, targetPreferences, targetGender);
  const identityAllowed = effective.value.includes('Everyone') || Boolean(targetGender && effective.value.includes(targetGender));
  return identityAllowed && preferenceMatches(targetPreferences, viewerGender);
}

function preferenceMatches(preferences: string[], identity: string | null): boolean {
  if (!preferences.length || preferences.includes('Prefer not to say')) return false;
  if (preferences.includes('Everyone')) return true;
  if (!identity) return false;
  const category = identity === 'Woman' ? 'Women' : identity === 'Man' ? 'Men' : 'Non-binary People';
  return preferences.includes(category);
}

export function isAdult(dateOfBirth: Date): boolean {
  const now = new Date();
  let age = now.getFullYear() - dateOfBirth.getFullYear();
  if (now.getMonth() < dateOfBirth.getMonth() || (now.getMonth() === dateOfBirth.getMonth() && now.getDate() < dateOfBirth.getDate())) age -= 1;
  return age >= 18;
}
