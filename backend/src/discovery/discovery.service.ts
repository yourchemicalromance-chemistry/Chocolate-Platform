import { createHash, createHmac, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { MatchStatus, ModerationActionType, NotificationType, Prisma, ProfileReactionType, UserReportStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { areDiscoveryPreferencesCompatible, DiscoveryPrivacyService, isAdult, resolveEffectiveDiscoveryGenderPreference, type EffectiveDiscoveryGenderPreference } from './discovery-privacy.service.js';
import { coarsenDiscoveryCoordinate } from './discovery-rate-limit.service.js';
import type { AreaExclusionZoneDto, CreateDiscoveryFeedSnapshotDto, DiscoveryFeedSnapshotPositionDto, LocationSearchDto, ModerationAccountStatusDto, NearbyDiscoveryDto, ProfileActionDto, ReviewReportDto, UpdateBrowsePreferencesDto, UpdatePrivacySettingsDto, UserReportDto } from './discovery.dto.js';
import type { DiscoveryMode } from '../profile/dto/update-discovery-modes.dto.js';
import type { DatingIntent } from '../profile/dto/update-intents.dto.js';
import { INTERESTS, LIFESTYLES } from '../profile/dto/profile-onboarding.dto.js';
import { PROFILE_COMPATIBILITY_VERSION, ProfileCompatibilityService, type ProfileCompatibilityData, type ProfileCompatibilityResult } from './profile-compatibility.service.js';
import { isAuthorizedSyntheticProfileViewer, mayInteractWithSyntheticProfile, mayUseSyntheticBatchDiscoveryQaException, SYNTHETIC_DISCOVERY_QA_BATCH_ID } from './synthetic-profile-authorization.js';

const ALLOWED_RADII = [5, 10, 25, 50, 100];
const COMPATIBILITY_PROFILE_BATCH_SIZE = 500;
type GeoPoint = { latitude: number; longitude: number; areaLabel?: string; radiusKm?: number };
type CandidateRow = { userId: string; distanceBand: string | null; isSynthetic: boolean; location: string | null };
type DirectSearchCandidateRow = { userId: string };
type SnapshotFilterInputs = Pick<CreateDiscoveryFeedSnapshotDto, 'intent' | 'minAge' | 'maxAge'> & {
  effectiveGenderPreference?: EffectiveDiscoveryGenderPreference;
};
type SnapshotItem = { id: string };
type SnapshotPageResult = {
  snapshotId: string;
  profiles: Array<Record<string, unknown>>;
  nextCursor: string | null;
  exhausted: boolean;
  positionOrdinal: number;
  positionRevision: number;
};

const DIRECT_SEARCH_RESULT_LIMIT = 20;
// Existing discovery order is distance first, then profile creation time.
// This version also invalidates snapshots created by the former score-ranked path.
const SNAPSHOT_ORDER_VERSION = 'distance-created-v1';

function genderFilterQuery(selectedGenders: readonly string[] | undefined, applied: boolean | undefined): string {
  const params = new URLSearchParams();
  if (selectedGenders?.length) params.set('genderIdentities', selectedGenders.join(','));
  if (applied) params.set('genderFilterApplied', 'true');
  const query = params.toString();
  return query ? `?${query}` : '';
}

async function acquireProfilePairLock(tx: Prisma.TransactionClient, pair: string): Promise<void> {
  await tx.$queryRaw<Array<{ locked: number }>>`
    WITH pair_lock AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 0))
    )
    SELECT 1::int AS locked FROM pair_lock
  `;
}

@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: DiscoveryPrivacyService,
    private readonly compatibility: ProfileCompatibilityService = new ProfileCompatibilityService(),
  ) {}

  async getBrowsePreferences(userId: string) {
    const saved = await this.prisma.browsePreference.findUnique({ where: { userId } });
    return {
      preferences: {
        minAge: saved?.minAge ?? 18,
        maxAge: saved?.maxAge ?? 100,
        interests: saved?.interests ?? [],
        lifestyles: saved?.lifestyles ?? [],
      },
      availableOptions: { interests: INTERESTS, lifestyles: LIFESTYLES },
    };
  }

  async updateBrowsePreferences(userId: string, input: UpdateBrowsePreferencesDto) {
    if (input.minAge > input.maxAge) throw new BadRequestException('Minimum age must not exceed maximum age.');
    const values = {
      minAge: input.minAge,
      maxAge: input.maxAge,
      interests: input.interests,
      lifestyles: input.lifestyles,
    };
    const saved = await this.prisma.browsePreference.upsert({
      where: { userId },
      create: { userId, ...values },
      update: values,
    });
    return {
      preferences: {
        minAge: saved.minAge,
        maxAge: saved.maxAge,
        interests: saved.interests,
        lifestyles: saved.lifestyles,
      },
      availableOptions: { interests: INTERESTS, lifestyles: LIFESTYLES },
    };
  }

  async getPrivacySettings(userId: string) {
    const settings = await this.prisma.profilePrivacySetting.findUnique({ where: { userId } });
    const areaExclusionZones = await this.prisma.$queryRaw<Array<{
      id: string;
      areaLabel: string | null;
      latitude: number | null;
      longitude: number | null;
      radiusKm: number;
    }>>`
      SELECT "id"::text AS "id", "areaLabel",
        CASE WHEN "location" IS NULL THEN NULL ELSE ST_Y("location"::geometry)::float8 END AS "latitude",
        CASE WHEN "location" IS NULL THEN NULL ELSE ST_X("location"::geometry)::float8 END AS "longitude",
        "radiusKm"
      FROM "AreaExclusionZone"
      WHERE "userId" = ${userId}::uuid
      ORDER BY "createdAt" ASC, "id" ASC
    `;
    return {
      ...(settings ?? { userId, contactLockEnabled: false, neighbourhoodLockEnabled: false, areaExclusionEnabled: false, undiscoverableEnabled: false, showSexualOrientation: false, excludedArea: null }),
      areaExclusionZones,
    };
  }

  async updatePrivacySettings(userId: string, input: UpdatePrivacySettingsDto) {
    const previous = await this.prisma.profilePrivacySetting.findUnique({ where: { userId } });
    const areaEnabled = input.areaExclusionEnabled ?? previous?.areaExclusionEnabled ?? false;
    const legacyAreaLabel = input.excludedArea !== undefined ? input.excludedArea?.trim() || null : previous?.excludedArea ?? null;
    const legacyCoordinatesSupplied = input.excludedLatitude !== undefined || input.excludedLongitude !== undefined;
    if (legacyCoordinatesSupplied && (input.excludedLatitude == null || input.excludedLongitude == null || !legacyAreaLabel)) {
      throw new BadRequestException('Choose a locality and valid coordinates for the exclusion zone.');
    }
    const contactLockEnabled = input.contactLockEnabled ?? previous?.contactLockEnabled ?? false;
    if (contactLockEnabled && input.contacts === undefined) {
      const existingContactCount = await this.prisma.profileContactHash.count({ where: { userId } });
      if (existingContactCount === 0) throw new BadRequestException('Contact Lock requires a contact list to be synchronized.');
    }
    if (contactLockEnabled && input.contacts !== undefined) {
      const normalized = this.visibility.contactDigests(input.contacts);
      if (normalized.length === 0) throw new BadRequestException('At least one valid contact is required to enable Contact Lock.');
    }

    const existingZones = await this.prisma.areaExclusionZone.findMany({ where: { userId }, select: { id: true, areaLabel: true, radiusKm: true } });
    const existingZoneById = new Map(existingZones.map(zone => [zone.id, zone]));
    const suppliedZones = input.areaExclusionZones;
    const suppliedIds = suppliedZones?.flatMap(zone => zone.id ? [zone.id] : []) ?? [];
    if (new Set(suppliedIds).size !== suppliedIds.length) throw new BadRequestException('An Area Exclusion zone was included more than once.');
    for (const zone of suppliedZones ?? []) {
      validateAreaExclusionZone(zone);
      if (zone.id && !existingZoneById.has(zone.id)) throw new BadRequestException('An Area Exclusion zone is not available. Refresh privacy settings and try again.');
      const existing = zone.id ? existingZoneById.get(zone.id) : undefined;
      const hasLatitude = zone.latitude !== undefined && zone.latitude !== null;
      const hasLongitude = zone.longitude !== undefined && zone.longitude !== null;
      if (hasLatitude !== hasLongitude) throw new BadRequestException('Choose a valid location for the exclusion zone.');
      if (!existing && (!hasLatitude || !hasLongitude || !zone.areaLabel?.trim())) {
        throw new BadRequestException('Search for and select a locality before adding an exclusion zone.');
      }
      if (existing && !hasLatitude && zone.areaLabel !== undefined && zone.areaLabel !== existing.areaLabel) {
        throw new BadRequestException('Search for and select the new locality before editing this exclusion zone.');
      }
    }
    const legacyZoneNeedsWrite = suppliedZones === undefined && legacyCoordinatesSupplied;
    if (areaEnabled && suppliedZones?.length === 0 && !legacyZoneNeedsWrite) {
      throw new BadRequestException('Add at least one valid Area Exclusion zone before enabling this setting.');
    }

    await this.prisma.$transaction(async tx => {
      await tx.profilePrivacySetting.upsert({
        where: { userId },
        create: {
          userId,
          contactLockEnabled,
          neighbourhoodLockEnabled: input.neighbourhoodLockEnabled ?? false,
          areaExclusionEnabled: areaEnabled,
          undiscoverableEnabled: input.undiscoverableEnabled ?? false,
          showSexualOrientation: input.showSexualOrientation ?? false,
          excludedArea: legacyAreaLabel,
        },
        update: {
          ...(input.contactLockEnabled !== undefined ? { contactLockEnabled } : {}),
          ...(input.neighbourhoodLockEnabled !== undefined ? { neighbourhoodLockEnabled: input.neighbourhoodLockEnabled } : {}),
          ...(input.areaExclusionEnabled !== undefined ? { areaExclusionEnabled: areaEnabled } : {}),
          ...(input.undiscoverableEnabled !== undefined ? { undiscoverableEnabled: input.undiscoverableEnabled } : {}),
          ...(input.showSexualOrientation !== undefined ? { showSexualOrientation: input.showSexualOrientation } : {}),
          ...(input.excludedArea !== undefined ? { excludedArea: legacyAreaLabel } : {}),
        },
      });

      if (suppliedZones !== undefined) {
        await tx.areaExclusionZone.deleteMany({ where: { userId, ...(suppliedIds.length ? { id: { notIn: suppliedIds } } : {}) } });
        for (const zone of suppliedZones) {
          const label = zone.areaLabel?.trim() || null;
          const hasCoordinates = zone.latitude !== undefined && zone.latitude !== null && zone.longitude !== undefined && zone.longitude !== null;
          if (zone.id) {
            if (hasCoordinates) {
              await tx.$executeRaw`
                UPDATE "AreaExclusionZone"
                SET "areaLabel" = ${label},
                    "location" = ST_SetSRID(ST_MakePoint(${zone.longitude!}, ${zone.latitude!}), 4326)::geography,
                    "radiusKm" = ${zone.radiusKm}, "updatedAt" = NOW()
                WHERE "id" = ${zone.id}::uuid AND "userId" = ${userId}::uuid
              `;
            } else {
              await tx.areaExclusionZone.update({
                where: { id: zone.id },
                data: { ...(zone.areaLabel !== undefined ? { areaLabel: label } : {}), radiusKm: zone.radiusKm },
              });
            }
          } else {
            const id = randomUUID();
            await tx.$executeRaw`
              INSERT INTO "AreaExclusionZone" ("id", "userId", "areaLabel", "location", "radiusKm", "createdAt", "updatedAt")
              VALUES (${id}::uuid, ${userId}::uuid, ${label},
                ST_SetSRID(ST_MakePoint(${zone.longitude!}, ${zone.latitude!}), 4326)::geography,
                ${zone.radiusKm}, NOW(), NOW())
            `;
          }
        }
      } else if (legacyZoneNeedsWrite) {
        const matchingLegacyZone = await tx.areaExclusionZone.findFirst({ where: { userId, areaLabel: legacyAreaLabel }, orderBy: { createdAt: 'asc' }, select: { id: true } });
        const latitude = input.excludedLatitude!;
        const longitude = input.excludedLongitude!;
        if (matchingLegacyZone) {
          await tx.$executeRaw`
            UPDATE "AreaExclusionZone"
            SET "areaLabel" = ${legacyAreaLabel},
                "location" = ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography,
                "radiusKm" = 5, "updatedAt" = NOW()
            WHERE "id" = ${matchingLegacyZone.id}::uuid AND "userId" = ${userId}::uuid
          `;
        } else {
          const id = randomUUID();
          await tx.$executeRaw`
            INSERT INTO "AreaExclusionZone" ("id", "userId", "areaLabel", "location", "radiusKm", "createdAt", "updatedAt")
            VALUES (${id}::uuid, ${userId}::uuid, ${legacyAreaLabel},
              ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography, 5, NOW(), NOW())
          `;
        }
      }

      if (areaEnabled) {
        const [activeZoneState] = await tx.$queryRaw<Array<{ zoneCount: number; incompleteCount: number }>>`
          SELECT COUNT(*)::int AS "zoneCount",
            COUNT(*) FILTER (WHERE "areaLabel" IS NULL OR btrim("areaLabel") = '' OR "location" IS NULL)::int AS "incompleteCount"
          FROM "AreaExclusionZone" WHERE "userId" = ${userId}::uuid
        `;
        if (!activeZoneState?.zoneCount || activeZoneState.incompleteCount > 0) {
          throw new BadRequestException('Area Exclusion needs at least one complete locality and every zone must have a selected location.');
        }
      }

      if (input.contacts !== undefined) {
        const digests = this.visibility.contactDigests(input.contacts);
        await tx.profileContactHash.deleteMany({ where: { userId } });
        if (digests.length) await tx.profileContactHash.createMany({ data: digests.map(digest => ({ userId, digest })) });
      }
      if (!contactLockEnabled) await tx.profileContactHash.deleteMany({ where: { userId } });
    });
    return this.getPrivacySettings(userId);
  }

  async nearby(userId: string, input: NearbyDiscoveryDto) {
    await this.saveGeoLocation(userId, input);
    return this.getFeed(userId, { locationFilter: 'nearby' });
  }

  async locationSearch(userId: string, input: LocationSearchDto) {
    this.assertRadius(input.radiusKm);
    await this.prisma.$executeRaw`
      INSERT INTO "DiscoverySearchPreference" ("userId", "location", "areaLabel", "radiusKm", "updatedAt")
      VALUES (${userId}::uuid, ST_SetSRID(ST_MakePoint(${coarsenDiscoveryCoordinate(input.longitude)}, ${coarsenDiscoveryCoordinate(input.latitude)}), 4326)::geography, ${input.locationLabel.trim()}, ${input.radiusKm}, NOW())
      ON CONFLICT ("userId") DO UPDATE SET
        "location" = EXCLUDED."location", "areaLabel" = EXCLUDED."areaLabel", "radiusKm" = EXCLUDED."radiusKm", "updatedAt" = NOW()
    `;
    return this.getFeed(userId, { locationFilter: 'search' });
  }

  async getLocationSearchPreference(userId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ areaLabel: string; radiusKm: number }>>`
      SELECT "areaLabel", "radiusKm" FROM "DiscoverySearchPreference" WHERE "userId" = ${userId}::uuid
    `;
    return rows[0] ?? null;
  }

  async getNearbyPreference(userId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ areaLabel: string | null; radiusKm: number }>>`
      SELECT "areaLabel", "radiusKm" FROM "ProfileGeoLocation" WHERE "userId" = ${userId}::uuid
    `;
    return rows[0] ?? null;
  }

  private async saveGeoLocation(userId: string, input: NearbyDiscoveryDto) {
    this.assertRadius(input.radiusKm);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { accountStatus: true } });
    if (!user || user.accountStatus !== 'ACTIVE') throw new ForbiddenException('Account is not available for discovery.');
    await this.prisma.$executeRaw`
      INSERT INTO "ProfileGeoLocation" ("userId", "location", "areaLabel", "radiusKm", "updatedAt")
      VALUES (${userId}::uuid, ST_SetSRID(ST_MakePoint(${coarsenDiscoveryCoordinate(input.longitude)}, ${coarsenDiscoveryCoordinate(input.latitude)}), 4326)::geography, ${input.areaLabel?.trim() || null}, ${input.radiusKm}, NOW())
      ON CONFLICT ("userId") DO UPDATE SET
        "location" = EXCLUDED."location", "areaLabel" = EXCLUDED."areaLabel", "radiusKm" = EXCLUDED."radiusKm", "updatedAt" = NOW()
    `;
  }

  private async getSavedDiscoveryMode(userId: string, requestedMode?: DiscoveryMode): Promise<DiscoveryMode> {
    const rows = await this.prisma.discoveryModeSelection.findMany({ where: { userId }, select: { mode: true } });
    const savedModes = rows.map(({ mode }) => mode).filter((mode): mode is DiscoveryMode =>
      mode === 'algorithmic' || mode === 'browse' || mode === 'kismat');
    if (savedModes.length === 0) {
      const hasLegacyNearby = rows.some(({ mode }) => mode === 'nearby');
      throw new BadRequestException(hasLegacyNearby
        ? 'Choose an Algorithmic, Browse, or KISMAT mode. Your legacy Nearby selection is preserved as a location preference.'
        : 'Choose a discovery mode before requesting profiles.');
    }
    if (savedModes.length > 1) {
      throw new ConflictException('Multiple discovery modes are saved. Choose one mode to replace the legacy selection.');
    }
    const savedMode = savedModes[0];
    if (requestedMode && requestedMode !== savedMode) {
      throw new ForbiddenException('The requested discovery mode is not your saved mode.');
    }
    return savedMode;
  }

  async getFeed(userId: string, options: { mode?: DiscoveryMode; intent?: DatingIntent; locationFilter?: 'nearby' | 'search'; query?: string; targetId?: string; page?: number; pageSize?: number; minAge?: number; maxAge?: number; genderIdentity?: string; genderIdentities?: string[]; genderFilterApplied?: boolean } = {}) {
    const mode = await this.getSavedDiscoveryMode(userId, options.mode);
    const page = Math.max(0, Math.min(options.page ?? 0, 999));
    const pageSize = Math.max(1, Math.min(options.pageSize ?? 30, 30));
    const collectAll = mode !== 'kismat' && !options.locationFilter && !options.targetId;
    const rows = await this.getEligibleFeed(userId, { ...options, page: collectAll ? 0 : page, pageSize }, collectAll);
    // KISMAT selects from the eligible set before scoring; compatibility is display-only.
    if (mode === 'kismat') return this.addCompatibilityScores(userId, rows);

    const scored = await this.addCompatibilityScores(userId, rows);
    if (options.locationFilter || options.targetId) return scored;
    return scored.slice(page * pageSize, (page + 1) * pageSize);
  }

  private async getEligibleFeed(userId: string, options: { mode?: DiscoveryMode; intent?: DatingIntent; locationFilter?: 'nearby' | 'search'; query?: string; targetId?: string; targetIds?: string[]; page?: number; pageSize?: number; minAge?: number; maxAge?: number; genderIdentity?: string; genderIdentities?: string[]; genderFilterApplied?: boolean; effectiveGenderPreference?: EffectiveDiscoveryGenderPreference } = {}, collectAll = false) {
    const mode = await this.getSavedDiscoveryMode(userId, options.mode);
    const requiresCandidateIntent = !options.locationFilter && !options.targetId && mode !== 'kismat';
    if (requiresCandidateIntent && !options.intent) {
      throw new BadRequestException('Choose a dating intent before requesting discovery profiles.');
    }
    if (options.intent) {
      const savedIntents = await this.prisma.datingIntentSelection.findMany({ where: { userId }, select: { intent: true } });
      if (!savedIntents.some(({ intent }) => intent === options.intent)) {
        throw new ForbiddenException('The requested intent is not your saved preference.');
      }
    }
    const browsePreferences = mode === 'browse' && !options.locationFilter
      ? await this.prisma.browsePreference.findUnique({ where: { userId } })
      : null;
    const viewer = await this.prisma.profile.findUnique({
      where: { userId }, include: { interestedIn: true, owner: { select: { accountStatus: true, dateOfBirth: true, isSynthetic: true } } },
    });
    if (!viewer?.completedAt) throw new ForbiddenException('Complete your profile to use discovery.');
    if (viewer.owner.isSynthetic) throw new ForbiddenException('Synthetic accounts cannot discover genuine profiles.');
    if (viewer.owner.accountStatus !== 'ACTIVE' || !isAdult(viewer.owner.dateOfBirth)) {
      throw new ForbiddenException('Account is not eligible for discovery.');
    }
    const storedPoint = options.locationFilter === 'search'
      ? await this.getStoredPoint('DiscoverySearchPreference', userId)
      : await this.getStoredPoint('ProfileGeoLocation', userId);
    const radiusKm = options.locationFilter ? storedPoint?.radiusKm ?? null : null;
    if (options.locationFilter && !storedPoint) throw new BadRequestException('Choose a search location first.');
    const locationSql = storedPoint
      ? Prisma.sql`ST_SetSRID(ST_MakePoint(${storedPoint.longitude}, ${storedPoint.latitude}), 4326)::geography`
      : Prisma.sql`NULL::geography`;
    const viewerMeeting = viewer.interestedIn.map(item => item.value);
    const selectedGenders = options.genderIdentities?.length ? [...new Set(options.genderIdentities)] : options.genderIdentity?.trim() ? [options.genderIdentity.trim()] : [];
    const effectiveGenderPreference = options.effectiveGenderPreference
      ?? resolveEffectiveDiscoveryGenderPreference(viewerMeeting, selectedGenders, options.genderFilterApplied);
    if (effectiveGenderPreference.source === 'profile' && (!effectiveGenderPreference.value.length || effectiveGenderPreference.value.includes('Prefer not to say'))) return [];
    const syntheticBatchQaException = mayUseSyntheticBatchDiscoveryQaException(userId, true, SYNTHETIC_DISCOVERY_QA_BATCH_ID);
    const page = Math.max(0, Math.min(options.page ?? 0, 999));
    const pageSize = Math.max(1, Math.min(options.pageSize ?? 30, 30));
    const viewerContactDigests = this.visibility.contactDigests([...(await this.getViewerContactValues(userId))]);
    const radiusFilter = radiusKm === null ? Prisma.empty : Prisma.sql`AND loc."location" IS NOT NULL AND ST_DWithin(loc."location", origin."point", ${radiusKm * 1000})`;
    const query = options.query?.trim();
    if (options.minAge !== undefined && options.maxAge !== undefined && options.minAge > options.maxAge) throw new BadRequestException('Minimum age must not exceed maximum age.');
    const escapedQuery = query?.replace(/[\\%_]/g, value => `\\${value}`);
    const searchPattern = escapedQuery ? `%${escapedQuery}%` : null;
    const searchFilter = searchPattern ? Prisma.sql`AND (
      p."displayName" ILIKE ${searchPattern} ESCAPE '\\' OR COALESCE(p."bio", '') ILIKE ${searchPattern} ESCAPE '\\' OR COALESCE(loc."areaLabel", '') ILIKE ${searchPattern} ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM "ProfileInterest" i WHERE i."userId" = u."id" AND i."value" ILIKE ${searchPattern} ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM "ProfileLanguage" l WHERE l."userId" = u."id" AND l."value" ILIKE ${searchPattern} ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM "ProfileLifestyle" s WHERE s."userId" = u."id" AND s."value" ILIKE ${searchPattern} ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM "ProfileValue" v WHERE v."userId" = u."id" AND v."value" ILIKE ${searchPattern} ESCAPE '\\')
    )` : Prisma.empty;
    const effectiveMinAge = browsePreferences
      ? Math.max(options.minAge ?? 18, browsePreferences.minAge)
      : options.minAge;
    const effectiveMaxAge = browsePreferences
      ? Math.min(options.maxAge ?? 100, browsePreferences.maxAge)
      : options.maxAge;
    const ageFilter = Prisma.sql`${effectiveMinAge === undefined ? Prisma.empty : Prisma.sql`AND u."dateOfBirth" <= CURRENT_DATE - (${effectiveMinAge} * INTERVAL '1 year')`}
      ${effectiveMaxAge === undefined ? Prisma.empty : Prisma.sql`AND u."dateOfBirth" > CURRENT_DATE - (${effectiveMaxAge + 1} * INTERVAL '1 year')`}`;
    const candidateIntentFilter = options.intent && requiresCandidateIntent
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM "DatingIntentSelection" candidate_intent WHERE candidate_intent."userId" = u."id" AND candidate_intent."intent" = ${options.intent})`
      : Prisma.empty;
    const browseInterestFilter = browsePreferences?.interests.length
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM "ProfileInterest" browse_interest WHERE browse_interest."userId" = u."id" AND browse_interest."value" = ANY(${browsePreferences.interests}::text[]))`
      : Prisma.empty;
    const browseLifestyleFilter = browsePreferences?.lifestyles.length
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM "ProfileLifestyle" browse_lifestyle WHERE browse_lifestyle."userId" = u."id" AND browse_lifestyle."value" = ANY(${browsePreferences.lifestyles}::text[]))`
      : Prisma.empty;
    const genderFilter = effectiveGenderPreference.source === 'dashboard' && !effectiveGenderPreference.value.includes('Everyone')
      ? Prisma.sql`AND p."genderIdentity" = ANY(${effectiveGenderPreference.value}::text[])`
      : Prisma.empty;
    const targetFilter = options.targetIds?.length
      ? Prisma.sql`AND u."id" = ANY(${options.targetIds}::uuid[])`
      : options.targetId ? Prisma.sql`AND u."id" = ${options.targetId}::uuid` : Prisma.empty;
    const reactionFilter = options.targetId ? Prisma.empty : Prisma.sql`AND NOT EXISTS (
          SELECT 1 FROM "ProfileReaction" r WHERE r."actorId" = ${userId}::uuid AND r."targetId" = u."id" AND r."action" IN ('LIKE', 'SUPER_LIKE', 'CHOCOLATE', 'PASS'${mode === 'kismat' ? Prisma.sql`, 'VIEW'` : Prisma.empty})
        ) AND NOT EXISTS (
          SELECT 1 FROM "SavedProfile" s WHERE s."ownerId" = ${userId}::uuid AND s."targetId" = u."id"
        )`;
    const pageStart = mode === 'kismat' ? 0 : page * pageSize;
    const pageEnd = mode === 'kismat' || collectAll ? Number.POSITIVE_INFINITY : pageStart + pageSize;
    const eligibleProfiles: Array<{
      id: string; name: string; age: number; distanceKm: null; distanceBand: string | null; location: string;
      profession: string; interests: string; about: string; image: string; verified: boolean; cardMarker?: 'Ⓢ';
      online: boolean; isSaved: boolean;
    }> = [];
    let candidateOffset = 0;
    let candidateBatch: CandidateRow[] = [];
    // Meeting-preference and display-name checks run after SQL candidate pagination.
    // Continue through ordered batches until this eligible page is full or candidates end.
    do {
      candidateBatch = await this.prisma.$queryRaw<CandidateRow[]>`
      SELECT u."id" AS "userId", u."isSynthetic", loc."areaLabel" AS "location",
        CASE WHEN origin."point" IS NULL OR loc."location" IS NULL THEN NULL
          WHEN ST_Distance(loc."location", origin."point") <= 10000 THEN 'Within 10 km'
          WHEN ST_Distance(loc."location", origin."point") <= 50000 THEN '10–50 km'
          ELSE 'Over 50 km' END AS "distanceBand"
      FROM "User" u
      JOIN "Profile" p ON p."userId" = u."id"
      LEFT JOIN "ProfileGeoLocation" loc ON loc."userId" = u."id"
      LEFT JOIN "ProfilePrivacySetting" candidate_privacy ON candidate_privacy."userId" = u."id"
      LEFT JOIN LATERAL (
        SELECT ST_SetSRID(ST_MakePoint(ROUND(ST_X(gl."location"::geometry)::numeric, 2)::float8, ROUND(ST_Y(gl."location"::geometry)::numeric, 2)::float8), 4326)::geography AS "location"
        FROM "ProfileGeoLocation" gl WHERE gl."userId" = ${userId}::uuid AND gl."location" IS NOT NULL
      ) viewer_loc ON TRUE
      CROSS JOIN (SELECT ${locationSql} AS "point") origin
      WHERE u."id" <> ${userId}::uuid
        AND u."accountStatus" = 'ACTIVE'
        AND (NOT u."isSynthetic" OR ${isAuthorizedSyntheticProfileViewer(userId)})
        AND u."dateOfBirth" <= CURRENT_DATE - INTERVAL '18 years'
        ${ageFilter}
        ${genderFilter}
        ${candidateIntentFilter}
        ${browseInterestFilter}
        ${browseLifestyleFilter}
        AND p."completedAt" IS NOT NULL
        AND (
          EXISTS (SELECT 1 FROM "HumanVerification" hv WHERE hv."userId" = u."id" AND hv."status" = 'VERIFIED' AND hv."mediaAssetType" = 'AGE_INTERVIEW_VIDEO' AND hv."mediaProcessingStatus" = 'READY')
          OR (${syntheticBatchQaException} AND u."isSynthetic" = true AND u."syntheticBatchId" = ${SYNTHETIC_DISCOVERY_QA_BATCH_ID})
        )
        AND EXISTS (SELECT 1 FROM "ProfilePhoto" pp JOIN "MediaAsset" ma ON ma."id" = pp."assetId" WHERE pp."userId" = u."id" AND ma."type" = 'PROFILE_PHOTO' AND ma."processingStatus" = 'READY')
        AND NOT COALESCE(candidate_privacy."undiscoverableEnabled", false)
        AND NOT (
          COALESCE(candidate_privacy."contactLockEnabled", false)
          AND EXISTS (SELECT 1 FROM "ProfileContactHash" ch WHERE ch."userId" = u."id" AND ch."digest" = ANY(${viewerContactDigests}::text[]))
        )
        AND (
          NOT COALESCE(candidate_privacy."areaExclusionEnabled", false)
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
          NOT COALESCE(candidate_privacy."neighbourhoodLockEnabled", false)
          OR (viewer_loc."location" IS NOT NULL AND loc."location" IS NOT NULL
            AND NOT ST_DWithin(viewer_loc."location", loc."location", ${DiscoveryPrivacyService.neighbourhoodMeters}))
        )
        ${reactionFilter}
        AND NOT EXISTS (SELECT 1 FROM "UserBlock" b WHERE (b."blockerId" = ${userId}::uuid AND b."blockedId" = u."id") OR (b."blockerId" = u."id" AND b."blockedId" = ${userId}::uuid))
        ${radiusFilter}
        ${searchFilter}
        ${targetFilter}
        ${mode === 'kismat' ? Prisma.empty : Prisma.sql`ORDER BY CASE WHEN origin."point" IS NOT NULL THEN ST_Distance(loc."location", origin."point") END ASC, p."createdAt" DESC, u."id" ASC`}
        ${mode === 'kismat' ? Prisma.empty : Prisma.sql`LIMIT ${pageSize} OFFSET ${candidateOffset}`}
      `;
      if (!candidateBatch.length) break;

      const targets = await this.prisma.profile.findMany({
        where: { userId: { in: candidateBatch.map(candidate => candidate.userId) } },
        include: {
          interestedIn: true,
          interests: true,
          owner: { select: { dateOfBirth: true } },
          photos: {
            where: { asset: { type: 'PROFILE_PHOTO', processingStatus: 'READY' } },
            orderBy: [{ isMain: 'desc' }, { position: 'asc' }],
            take: 1,
            include: { asset: { select: { id: true } } },
          },
        },
      });
      const viewerGender = viewer.genderIdentity;
      const profileById = new Map(targets.map(target => [target.userId, target]));
      eligibleProfiles.push(...candidateBatch.flatMap(candidate => {
        if (candidate.isSynthetic && !isAuthorizedSyntheticProfileViewer(userId)) return [];
        const profile = profileById.get(candidate.userId);
        if (!profile || !profile.displayName || !areDiscoveryPreferencesCompatible(viewerMeeting, viewerGender, profile.interestedIn.map(item => item.value), profile.genderIdentity, selectedGenders, options.genderFilterApplied, effectiveGenderPreference)) return [];
        const photo = profile.photos[0];
        if (!photo) return [];
        return [{
          id: profile.userId,
          name: profile.displayName,
          age: calculateAge(profile.owner.dateOfBirth),
          distanceKm: null,
          distanceBand: candidate.distanceBand,
          location: candidate.location ?? '',
          profession: '',
          interests: profile.interests.map(item => item.value).join(' · '),
          about: profile.bio ?? '',
          image: `/media/discovery-profiles/${profile.userId}/${photo.asset.id}/content${genderFilterQuery(selectedGenders, options.genderFilterApplied)}`,
          verified: !candidate.isSynthetic,
          ...(candidate.isSynthetic ? { cardMarker: 'Ⓢ' as const } : {}),
          online: false,
          isSaved: false,
        }];
      }));
      candidateOffset += candidateBatch.length;
    } while (
      mode !== 'kismat'
      && eligibleProfiles.length < pageEnd
      && candidateBatch.length === pageSize
    );

    if (mode === 'kismat') {
      if (!eligibleProfiles.length) return [];
      return [eligibleProfiles[Math.floor(Math.random() * eligibleProfiles.length)]];
    }
    return collectAll ? eligibleProfiles : eligibleProfiles.slice(pageStart, pageEnd);
  }

  async startDiscoveryFeedSnapshot(userId: string, input: CreateDiscoveryFeedSnapshotDto): Promise<SnapshotPageResult> {
    if (input.mode === 'kismat') throw new BadRequestException('Feed snapshots are available for Algorithmic and Browse discovery.');
    const mode = await this.getSavedDiscoveryMode(userId, input.mode);
    const viewerPreference = await this.prisma.profile.findUnique({
      where: { userId },
      select: { interestedIn: { select: { value: true } } },
    });
    const effectiveGenderPreference = resolveEffectiveDiscoveryGenderPreference(
      viewerPreference?.interestedIn.map(item => item.value) ?? [],
      undefined,
      false,
    );
    const filters: SnapshotFilterInputs = {
      ...(input.intent ? { intent: input.intent } : {}),
      ...(input.minAge !== undefined ? { minAge: input.minAge } : {}),
      ...(input.maxAge !== undefined ? { maxAge: input.maxAge } : {}),
      effectiveGenderPreference,
    };
    const pageSize = Math.max(1, Math.min(input.pageSize ?? 30, 30));
    const fingerprint = await this.snapshotFilterFingerprint(userId, mode, filters, pageSize);

    let snapshot = await this.prisma.discoveryFeedSnapshot.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey: input.requestId } },
    });
    if (snapshot && (snapshot.mode !== mode || snapshot.filterFingerprint !== fingerprint)) {
      throw new ConflictException('This feed request was already used with different settings. Start a new feed request.');
    }

    if (!snapshot && input.action === 'resume') {
      snapshot = await this.prisma.discoveryFeedSnapshot.findFirst({
        where: { userId, mode, active: true, filterFingerprint: fingerprint },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      });
    }

    if (!snapshot) {
      const eligible = await this.getEligibleFeed(userId, { mode, ...filters, page: 0, pageSize: 30 }, true);
      // getEligibleFeed returns candidates in the established SQL order:
      // distance, profile creation time, then ID as a deterministic tie-break.
      // Compatibility data is added to the response later; it must not reorder
      // the persisted snapshot.
      const orderedItems: SnapshotItem[] = eligible.map(profile => ({ id: profile.id }));
      snapshot = await this.prisma.$transaction(async tx => {
        await tx.$queryRaw<Array<{ locked: number }>>`
          WITH feed_lock AS MATERIALIZED (
            SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}:${mode}`}, 0))
          ) SELECT 1::int AS locked FROM feed_lock
        `;
        const duplicate = await tx.discoveryFeedSnapshot.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: input.requestId } },
        });
        if (duplicate) return duplicate;
        if (input.action === 'resume') {
          const concurrentResume = await tx.discoveryFeedSnapshot.findFirst({
            where: { userId, mode, active: true, filterFingerprint: fingerprint },
            orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          });
          if (concurrentResume) return concurrentResume;
        }
        await tx.discoveryFeedSnapshot.updateMany({ where: { userId, mode, active: true }, data: { active: false } });
        return tx.discoveryFeedSnapshot.create({
          data: {
            userId,
            mode,
            filterFingerprint: fingerprint,
            scoreVersion: SNAPSHOT_ORDER_VERSION,
            orderedItems: orderedItems as unknown as Prisma.InputJsonValue,
            pageSize,
            positionOrdinal: 0,
            positionRevision: 0,
            active: true,
            idempotencyKey: input.requestId,
            filterInputs: filters as unknown as Prisma.InputJsonValue,
          },
        });
      }, { maxWait: 5000, timeout: 30000 });
    }

    const resumeOrdinal = input.action === 'resume' && snapshot.idempotencyKey !== input.requestId
      ? snapshot.positionOrdinal
      : 0;
    const requestKey = hashText(`${input.action}:${input.requestId}`);
    return this.deliverSnapshotPage(userId, snapshot.id, {
      startOrdinal: resumeOrdinal,
      requestKey,
      filters,
    });
  }

  async continueDiscoveryFeedSnapshot(userId: string, snapshotId: string, cursorToken: string): Promise<SnapshotPageResult> {
    const tokenHash = hashText(cursorToken);
    const snapshot = await this.prisma.discoveryFeedSnapshot.findFirst({
      where: { id: snapshotId, userId, active: true },
    });
    if (!snapshot) throw new NotFoundException('Discovery feed snapshot is unavailable.');
    const mode = snapshot.mode as DiscoveryMode;
    await this.getSavedDiscoveryMode(userId, mode);
    const rawFilters = snapshot.filterInputs as unknown as Partial<SnapshotFilterInputs>;
    const effectiveGenderPreference = rawFilters.effectiveGenderPreference;
    if (!effectiveGenderPreference || effectiveGenderPreference.source !== 'profile' || !Array.isArray(effectiveGenderPreference.value)
      || !effectiveGenderPreference.value.every(value => typeof value === 'string')
    ) {
      await this.prisma.discoveryFeedSnapshot.updateMany({ where: { id: snapshot.id, userId, active: true }, data: { active: false } });
      throw new ConflictException('This older feed snapshot does not use the saved profile preference. Start a new feed to continue safely.');
    }
    const filters = rawFilters as SnapshotFilterInputs;
    const currentFingerprint = await this.snapshotFilterFingerprint(userId, mode, filters, snapshot.pageSize);
    if (currentFingerprint !== snapshot.filterFingerprint) {
      await this.prisma.discoveryFeedSnapshot.updateMany({ where: { id: snapshot.id, userId, active: true }, data: { active: false } });
      throw new ConflictException('Discovery settings changed. Start or resume a feed with the current settings.');
    }
    const cursor = await this.prisma.discoveryFeedSnapshotCursor.findUnique({
      where: { snapshotId_tokenHash: { snapshotId, tokenHash } },
    });
    if (!cursor) throw new BadRequestException('Discovery cursor is invalid. Resume the saved feed to continue.');
    return this.deliverSnapshotPage(userId, snapshotId, {
      startOrdinal: cursor.nextOrdinal,
      requestKey: tokenHash,
      filters,
    });
  }

  async updateDiscoveryFeedSnapshotPosition(userId: string, snapshotId: string, input: DiscoveryFeedSnapshotPositionDto) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw<Array<{ locked: number }>>`
        WITH feed_lock AS MATERIALIZED (
          SELECT pg_advisory_xact_lock(hashtextextended(${snapshotId}, 0))
        ) SELECT 1::int AS locked FROM feed_lock
      `;
      const snapshot = await tx.discoveryFeedSnapshot.findFirst({ where: { id: snapshotId, userId, active: true } });
      if (!snapshot) throw new NotFoundException('Discovery feed snapshot is unavailable.');
      const items = snapshot.orderedItems as unknown as SnapshotItem[];
      const ordinal = items.findIndex(item => item.id === input.profileId);
      if (ordinal < 0) throw new BadRequestException('Profile is not part of this feed snapshot.');
      if (input.positionRevision <= snapshot.positionRevision) {
        return { positionOrdinal: snapshot.positionOrdinal, positionRevision: snapshot.positionRevision };
      }
      const updated = await tx.discoveryFeedSnapshot.update({
        where: { id: snapshotId },
        data: { positionOrdinal: ordinal, positionRevision: input.positionRevision },
        select: { positionOrdinal: true, positionRevision: true },
      });
      return updated;
    });
  }

  private async deliverSnapshotPage(
    userId: string,
    snapshotId: string,
    request: { startOrdinal: number; requestKey: string; filters: SnapshotFilterInputs },
  ): Promise<SnapshotPageResult> {
    const page = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw<Array<{ locked: number }>>`
        WITH feed_lock AS MATERIALIZED (
          SELECT pg_advisory_xact_lock(hashtextextended(${snapshotId}, 0))
        ) SELECT 1::int AS locked FROM feed_lock
      `;
      const snapshot = await tx.discoveryFeedSnapshot.findFirst({ where: { id: snapshotId, userId, active: true } });
      if (!snapshot) throw new NotFoundException('Discovery feed snapshot is unavailable.');
      const items = snapshot.orderedItems as unknown as SnapshotItem[];
      const cached = await tx.discoveryFeedSnapshotPage.findUnique({
        where: { snapshotId_requestKey: { snapshotId, requestKey: request.requestKey } },
      });
      let profileIds: string[];
      let nextOrdinal: number;
      if (cached) {
        profileIds = cached.profileIds as unknown as string[];
        nextOrdinal = cached.nextOrdinal;
      } else {
        profileIds = [];
        let ordinal = Math.max(0, Math.min(request.startOrdinal, items.length));
        while (ordinal < items.length && profileIds.length < snapshot.pageSize) {
          const chunk = items.slice(ordinal, ordinal + snapshot.pageSize);
          const eligible = await this.getEligibleFeed(userId, {
            mode: snapshot.mode as DiscoveryMode,
            ...request.filters,
            targetIds: chunk.map(item => item.id),
            page: 0,
            pageSize: Math.min(snapshot.pageSize, chunk.length),
          }, true);
          const eligibleIds = new Set(eligible.map(profile => profile.id));
          let scanned = 0;
          for (const item of chunk) {
            scanned += 1;
            if (eligibleIds.has(item.id)) profileIds.push(item.id);
            if (profileIds.length >= snapshot.pageSize) break;
          }
          ordinal += scanned;
        }
        nextOrdinal = ordinal;
        await tx.discoveryFeedSnapshotPage.create({
          data: {
            snapshotId,
            requestKey: request.requestKey,
            startOrdinal: request.startOrdinal,
            nextOrdinal,
            profileIds: profileIds as unknown as Prisma.InputJsonValue,
          },
        });
      }

      if (nextOrdinal < items.length) {
        const nextCursor = this.snapshotCursorToken(snapshotId, nextOrdinal);
        await tx.discoveryFeedSnapshotCursor.upsert({
          where: { snapshotId_tokenHash: { snapshotId, tokenHash: hashText(nextCursor) } },
          create: { snapshotId, tokenHash: hashText(nextCursor), nextOrdinal },
          update: { nextOrdinal },
        });
      }
      return { snapshot, profileIds, nextOrdinal, items };
    }, { maxWait: 5000, timeout: 30000 });

    const eligible = page.profileIds.length
      ? await this.getEligibleFeed(userId, {
          mode: page.snapshot.mode as DiscoveryMode,
          ...request.filters,
          targetIds: page.profileIds,
          page: 0,
          pageSize: page.profileIds.length,
        }, true)
      : [];
    const scored = await this.addCompatibilityScores(userId, eligible);
    const eligibleById = new Map(scored.map(profile => [profile.id, profile]));
    const profiles = page.profileIds.flatMap(id => {
      const profile = eligibleById.get(id);
      if (!profile) return [];
      return [{ ...profile, id }];
    });
    const nextCursor = page.nextOrdinal < page.items.length
      ? this.snapshotCursorToken(snapshotId, page.nextOrdinal)
      : null;
    return {
      snapshotId,
      profiles,
      nextCursor,
      exhausted: nextCursor === null,
      positionOrdinal: page.snapshot.positionOrdinal,
      positionRevision: page.snapshot.positionRevision,
    };
  }

  private async snapshotFilterFingerprint(userId: string, mode: DiscoveryMode, filters: SnapshotFilterInputs, pageSize: number) {
    const [savedMode, browsePreferences, storedPoint, viewer] = await Promise.all([
      this.getSavedDiscoveryMode(userId, mode),
      mode === 'browse' ? this.prisma.browsePreference.findUnique({ where: { userId } }) : Promise.resolve(null),
      mode === 'browse' ? this.getStoredPoint('ProfileGeoLocation', userId) : Promise.resolve(null),
      this.prisma.profile.findUnique({
        where: { userId },
        select: { interests: { select: { value: true } }, lifestyles: { select: { value: true } }, values: { select: { value: true } }, conversationStyles: { select: { value: true } }, languages: { select: { value: true } } },
      }),
    ]);
    const canonicalSet = (values: readonly { value: string }[] | null | undefined) => [...new Set((values ?? []).map(item => item.value.trim()).filter(Boolean))].sort();
    const canonical = {
      userId,
      mode: savedMode,
      filters,
      pageSize,
      scoreVersion: SNAPSHOT_ORDER_VERSION,
      browse: browsePreferences ? {
        minAge: browsePreferences.minAge,
        maxAge: browsePreferences.maxAge,
        interests: [...browsePreferences.interests].sort(),
        lifestyles: [...browsePreferences.lifestyles].sort(),
      } : null,
      locationOrder: storedPoint ? { latitude: storedPoint.latitude, longitude: storedPoint.longitude } : null,
      viewerSignals: viewer ? {
        interests: canonicalSet(viewer.interests),
        lifestyles: canonicalSet(viewer.lifestyles),
        values: canonicalSet(viewer.values),
        conversationStyles: canonicalSet(viewer.conversationStyles),
        languages: canonicalSet(viewer.languages),
      } : null,
    };
    return hashText(JSON.stringify(canonical));
  }

  private async addCompatibilityScores<T extends { id: string }>(userId: string, profiles: T[]): Promise<Array<T & ProfileCompatibilityResult>> {
    if (!profiles.length) return [];
    const userIds = [...new Set([userId, ...profiles.map(profile => profile.id)])];
    const scoringProfiles = [] as Array<{
      userId: string;
      interests: { value: string }[];
      lifestyles: { value: string }[];
      values: { value: string }[];
      conversationStyles: { value: string }[];
      languages: { value: string }[];
    }>;
    for (let offset = 0; offset < userIds.length; offset += COMPATIBILITY_PROFILE_BATCH_SIZE) {
      scoringProfiles.push(...await this.prisma.profile.findMany({
        where: { userId: { in: userIds.slice(offset, offset + COMPATIBILITY_PROFILE_BATCH_SIZE) } },
        select: {
          userId: true,
          interests: { select: { value: true } },
          lifestyles: { select: { value: true } },
          values: { select: { value: true } },
          conversationStyles: { select: { value: true } },
          languages: { select: { value: true } },
        },
      }));
    }
    const byId = new Map(scoringProfiles.map(profile => [profile.userId, profile]));
    const viewer = byId.get(userId);
    return profiles.map(profile => ({
      ...profile,
      ...(viewer ? this.compatibility.calculate(viewer as ProfileCompatibilityData, (byId.get(profile.id) ?? emptyCompatibilityData()) as ProfileCompatibilityData) : emptyCompatibilityResult()),
    }));
  }

  private snapshotCursorToken(snapshotId: string, nextOrdinal: number) {
    const secret = process.env.JWT_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32) throw new Error('JWT_SECRET must be configured with at least 32 bytes to issue feed cursors.');
    return createHmac('sha256', secret).update(`chocolate-discovery-feed-v1:${snapshotId}:${nextOrdinal}`).digest('base64url');
  }

  async directSearch(userId: string, rawQuery: string, selectedGenders?: string[], genderFilterApplied = false) {
    const query = rawQuery.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    if (query.length < 2) return [];

    if (/\d/.test(query) && !/\p{L}/u.test(query) && /^[\d\s()+.-]+$/.test(query)) {
      const phone = parsePhoneNumberFromString(query, 'IN');
      if (!phone?.isValid()) return [];

      // mobileNumber is uniquely indexed and registration stores this E.164 value.
      const target = await this.prisma.user.findUnique({
        where: { mobileNumber: phone.number },
        select: { id: true, accountStatus: true, isSynthetic: true },
      });
      if (!target || target.accountStatus !== 'ACTIVE' || (target.isSynthetic && !isAuthorizedSyntheticProfileViewer(userId))) return [];
      if (target.id === userId) {
        if (await this.visibility.isUndiscoverable(userId)) return [];
      } else if (!await this.canAccessWithDashboardFilter(userId, target.id, selectedGenders, genderFilterApplied)) return [];
      return this.addCompatibilityScores(userId, await this.loadDirectSearchProfiles([target.id], selectedGenders, genderFilterApplied));
    }

    const normalizedName = query.toLowerCase();
    const escapedPrefix = `${normalizedName.replace(/[\\%_]/g, value => `\\${value}`)}%`;
    const candidates = await this.prisma.$queryRaw<DirectSearchCandidateRow[]>`
      SELECT p."userId" AS "userId"
      FROM "Profile" p
      JOIN "User" u ON u."id" = p."userId"
      WHERE p."displayName" IS NOT NULL
        AND p."completedAt" IS NOT NULL
        AND u."accountStatus" = 'ACTIVE'
        AND (NOT u."isSynthetic" OR ${isAuthorizedSyntheticProfileViewer(userId)})
        AND lower(btrim(regexp_replace(p."displayName", '[[:space:]]+', ' ', 'g'))) LIKE ${escapedPrefix} ESCAPE '\\'
      ORDER BY lower(btrim(regexp_replace(p."displayName", '[[:space:]]+', ' ', 'g'))), p."userId"
      LIMIT ${DIRECT_SEARCH_RESULT_LIMIT}
    `;
    const visibleIds: string[] = [];
    for (const candidate of candidates) {
      if (candidate.userId === userId) {
        if (await this.visibility.isUndiscoverable(userId)) continue;
      } else if (!await this.canAccessWithDashboardFilter(userId, candidate.userId, selectedGenders, genderFilterApplied)) continue;
      visibleIds.push(candidate.userId);
      if (visibleIds.length === DIRECT_SEARCH_RESULT_LIMIT) break;
    }
    return this.addCompatibilityScores(userId, await this.loadDirectSearchProfiles(visibleIds, selectedGenders, genderFilterApplied));
  }

  private canAccessWithDashboardFilter(viewerId: string, targetId: string, selectedGenders?: readonly string[], applied = false) {
    return applied
      ? this.visibility.canAccessProfile(viewerId, targetId, selectedGenders, true)
      : this.visibility.canAccessProfile(viewerId, targetId, selectedGenders);
  }

  private async loadDirectSearchProfiles(userIds: string[], selectedGenders?: string[], genderFilterApplied = false) {
    if (!userIds.length) return [];
    const profiles = await this.prisma.profile.findMany({
      where: { userId: { in: userIds } },
      select: {
        userId: true,
        displayName: true,
        bio: true,
        interests: { select: { value: true } },
        owner: { select: { dateOfBirth: true, isSynthetic: true } },
        photos: {
          where: { asset: { type: 'PROFILE_PHOTO', processingStatus: 'READY' } },
          orderBy: [{ isMain: 'desc' }, { position: 'asc' }],
          take: 1,
          select: { asset: { select: { id: true } } },
        },
      },
    });
    const profileById = new Map(profiles.map(profile => [profile.userId, profile]));
    return userIds.flatMap(id => {
      const profile = profileById.get(id);
      const photo = profile?.photos[0];
      if (!profile?.displayName || !photo) return [];
      return [{
        id: profile.userId,
        name: profile.displayName,
        age: calculateAge(profile.owner.dateOfBirth),
        distanceKm: null,
        distanceBand: null,
        location: '',
        profession: '',
        interests: profile.interests.map(item => item.value).join(' · '),
        about: profile.bio ?? '',
        image: `/media/discovery-profiles/${profile.userId}/${photo.asset.id}/content${genderFilterQuery(selectedGenders, genderFilterApplied)}`,
        verified: !profile.owner.isSynthetic,
        online: false,
        isSaved: false,
      }];
    });
  }

  async getProfile(userId: string, targetId: string, selectedGenders?: string[], genderFilterApplied = false) {
    if (!await this.canAccessWithDashboardFilter(userId, targetId, selectedGenders, genderFilterApplied)) throw new NotFoundException('Profile is not available.');
    const list = await this.getFeed(userId, { targetId, ...(selectedGenders?.length ? { genderIdentities: selectedGenders } : {}), ...(genderFilterApplied ? { genderFilterApplied: true } : {}) });
    const profile = list[0];
    if (!profile) throw new NotFoundException('Profile is not available.');
    const [details, saved, verification, intents] = await Promise.all([
      this.prisma.profile.findUnique({
        where: { userId: targetId },
        include: {
          interestedIn: true,
          languages: true,
          lifestyles: true,
          values: true,
          conversationStyles: true,
          photos: {
            where: { asset: { type: 'PROFILE_PHOTO', processingStatus: 'READY' } },
            orderBy: [{ isMain: 'desc' }, { position: 'asc' }],
            include: { asset: { select: { id: true } } },
          },
          owner: { select: { isSynthetic: true, privacySettings: { select: { showSexualOrientation: true } } } },
        },
      }),
      this.prisma.savedProfile.findUnique({ where: { ownerId_targetId: { ownerId: userId, targetId } }, select: { ownerId: true } }),
      this.prisma.humanVerification.findFirst({
        where: { userId: targetId, status: 'VERIFIED', mediaAssetType: 'AGE_INTERVIEW_VIDEO', mediaProcessingStatus: 'READY' },
        select: { id: true },
      }),
      this.prisma.datingIntentSelection.findMany({ where: { userId: targetId }, select: { intent: true } }),
    ]);
    if (!details) throw new NotFoundException('Profile is not available.');
    const photoFilter = genderFilterQuery(selectedGenders, genderFilterApplied);
    const photos = details.photos.map(photo => ({ uri: `/media/discovery-profiles/${targetId}/${photo.asset.id}/content${photoFilter}`, isMain: photo.isMain }));
    const { cardMarker: _cardMarker, ...profileDetails } = profile;
    void _cardMarker;
    return {
      ...profileDetails,
      genderIdentity: details.genderIdentity,
      sexualOrientation: details.owner.privacySettings?.showSexualOrientation ? details.sexualOrientation : null,
      interestedIn: details.interestedIn.map(item => item.value),
      prompt: details.selectedPrompt,
      promptAnswer: details.promptAnswer,
      languages: details.languages.map(item => item.value),
      lifestyles: details.lifestyles.map(item => item.value),
      values: details.values.map(item => item.value),
      conversationStyles: details.conversationStyles.map(item => item.value),
      datingIntents: intents.map(item => item.intent),
      photos,
      verified: Boolean(verification) && !details.owner.isSynthetic,
      isSaved: Boolean(saved),
    };
  }

  async action(userId: string, targetId: string, input: ProfileActionDto) {
    if (userId === targetId) throw new BadRequestException('You cannot react to your own profile.');
    if (input.action === ProfileReactionType.SUPER_LIKE) throw new BadRequestException('Super Like is no longer available. Send Chocolate instead.');
    if (!await this.canAccessWithDashboardFilter(userId, targetId, input.genderIdentities, input.genderFilterApplied)) throw new NotFoundException('Profile is not available.');
    const result = await this.prisma.$transaction(async tx => {
      const [actor, target] = await Promise.all([
        tx.user.findUnique({ where: { id: userId }, select: { isSynthetic: true } }),
        tx.user.findUnique({ where: { id: targetId }, select: { accountStatus: true, isSynthetic: true } }),
      ]);
      if (!actor || actor.isSynthetic) throw new ForbiddenException('Synthetic accounts cannot interact with profiles.');
      const syntheticActionAllowed = Boolean(target && (!target.isSynthetic || (
        (input.action === ProfileReactionType.LIKE || input.action === ProfileReactionType.CHOCOLATE)
        && mayInteractWithSyntheticProfile(userId, true)
      )));
      if (!target || target.accountStatus !== 'ACTIVE' || !syntheticActionAllowed) throw new NotFoundException('Profile is not available.');
      const pair = [userId, targetId].sort().join(':');
      await acquireProfilePairLock(tx, pair);
      const blocked = await tx.userBlock.findFirst({ where: { OR: [{ blockerId: userId, blockedId: targetId }, { blockerId: targetId, blockedId: userId }] }, select: { blockerId: true } });
      if (blocked) throw new NotFoundException('Profile is not available.');
      if (input.action === ProfileReactionType.LIKE) {
        await tx.savedProfile.upsert({
          where: { ownerId_targetId: { ownerId: userId, targetId } },
          create: { ownerId: userId, targetId },
          update: {},
        });
        return { mutualMatch: false };
      }
      const [firstUserId, secondUserId] = [userId, targetId].sort();
      const latestMatch = input.action === ProfileReactionType.CHOCOLATE
        ? await tx.match.findFirst({ where: { firstUserId, secondUserId }, orderBy: { generation: 'desc' }, select: { status: true, unmatchedAt: true } })
        : null;
      const sameActionAlreadyExists = Boolean(await tx.profileReaction.findUnique({ where: { actorId_targetId_action: { actorId: userId, targetId, action: input.action } }, select: { id: true } }));
      const freshAfterUnmatch = Boolean(latestMatch?.status === MatchStatus.UNMATCHED && latestMatch.unmatchedAt);
      if (input.action !== ProfileReactionType.VIEW) {
        await tx.profileReaction.deleteMany({ where: { actorId: userId, targetId, AND: [
          { action: { in: [ProfileReactionType.SUPER_LIKE, ProfileReactionType.CHOCOLATE, ProfileReactionType.PASS] } },
          { action: { not: input.action } },
        ] } });
      }
      const activeReaction = await tx.profileReaction.upsert({
        where: { actorId_targetId_action: { actorId: userId, targetId, action: input.action } },
        create: { actorId: userId, targetId, action: input.action },
        update: freshAfterUnmatch ? { createdAt: new Date() } : {},
      });
      if (!sameActionAlreadyExists || freshAfterUnmatch) {
        await tx.profileReactionHistory.create({ data: { actorId: userId, targetId, action: input.action } });
      }
      if (input.action !== ProfileReactionType.CHOCOLATE) return { mutualMatch: false };
      if (!sameActionAlreadyExists || freshAfterUnmatch) {
        await tx.notification.upsert({
          where: { recipientId_dedupeKey: { recipientId: targetId, dedupeKey: `chocolate:${userId}:${targetId}:${activeReaction.id}` } },
          create: { recipientId: targetId, actorId: userId, type: NotificationType.CHOCOLATE, dedupeKey: `chocolate:${userId}:${targetId}:${activeReaction.id}` },
          update: {},
        });
      }
      // A synthetic profile cannot provide genuine reciprocal intent. Ignore any
      // legacy synthetic reaction data so it can never create a match.
      if (target.isSynthetic) return { mutualMatch: false };
      const theirReaction = await tx.profileReaction.findUnique({ where: { actorId_targetId_action: { actorId: targetId, targetId: userId, action: ProfileReactionType.CHOCOLATE } }, select: { id: true, createdAt: true } });
      if (!theirReaction) return { mutualMatch: false };
      if (latestMatch?.status === MatchStatus.UNMATCHED && latestMatch.unmatchedAt && activeReaction.createdAt <= latestMatch.unmatchedAt) return { mutualMatch: false };
      if (latestMatch?.status === MatchStatus.UNMATCHED && latestMatch.unmatchedAt && theirReaction.createdAt <= latestMatch.unmatchedAt) return { mutualMatch: false };
      const activeMatch = await tx.match.findFirst({ where: { firstUserId, secondUserId, status: MatchStatus.ACTIVE } });
      if (activeMatch) return { mutualMatch: true };
      const match = await tx.match.create({ data: { firstUserId, secondUserId, generation: (latestMatch ? (await tx.match.findFirst({ where: { firstUserId, secondUserId }, orderBy: { generation: 'desc' }, select: { generation: true } }))?.generation ?? 0 : 0) + 1 } });
      for (const recipientId of [firstUserId, secondUserId]) {
        const actorId = recipientId === firstUserId ? secondUserId : firstUserId;
        await tx.notification.upsert({
          where: { recipientId_dedupeKey: { recipientId, dedupeKey: `match:${match.id}:${recipientId}` } },
          create: { recipientId, actorId, matchId: match.id, type: NotificationType.MATCH, dedupeKey: `match:${match.id}:${recipientId}` },
          update: {},
        });
      }
      return { mutualMatch: true };
    });
    return { action: input.action, mutualMatch: result.mutualMatch };
  }

  async resetSyntheticImpressions(userId: string) {
    if (!isAuthorizedSyntheticProfileViewer(userId)) throw new NotFoundException('Synthetic discovery resource is not available.');
    // PASS is the persistent feed-exhaustion record. Clear only passes on the
    // choc50-v1 synthetic batch; retain views, likes, chocolates, and every
    // reaction involving a genuine account.
    const result = await this.prisma.profileReaction.deleteMany({
      where: {
        actorId: userId,
        action: ProfileReactionType.PASS,
        target: { is: { isSynthetic: true, syntheticBatchId: 'choc50-v1' } },
      },
    });
    return { resetCount: result.count };
  }

  async saveProfile(userId: string, targetId: string) {
    if (!await this.visibility.canAccessProfile(userId, targetId)) throw new NotFoundException('Profile is not available.');
    await this.assertGenuineActor(userId);
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { accountStatus: true, isSynthetic: true } });
    if (!target || target.accountStatus !== 'ACTIVE' || !mayInteractWithSyntheticProfile(userId, target.isSynthetic)) {
      throw new NotFoundException('Profile is not available.');
    }
    await this.prisma.savedProfile.upsert({ where: { ownerId_targetId: { ownerId: userId, targetId } }, create: { ownerId: userId, targetId }, update: {} });
    return { saved: true };
  }

  async unsaveProfile(userId: string, targetId: string) {
    await this.assertGenuineActor(userId);
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { isSynthetic: true } });
    if (target?.isSynthetic && !mayInteractWithSyntheticProfile(userId, target.isSynthetic)) {
      throw new NotFoundException('Profile is not available.');
    }
    await this.prisma.savedProfile.deleteMany({ where: { ownerId: userId, targetId } });
    return { saved: false };
  }

  async getStats(userId: string) {
    const blocks = await this.prisma.userBlock.findMany({ where: { OR: [{ blockerId: userId }, { blockedId: userId }] }, select: { blockerId: true, blockedId: true } });
    const hiddenActors = blocks.map(row => row.blockerId === userId ? row.blockedId : row.blockerId);
    const [likes, matchedRows] = await Promise.all([
      this.prisma.profileReaction.count({ where: { targetId: userId, actorId: { notIn: hiddenActors }, actor: { isSynthetic: false }, action: ProfileReactionType.CHOCOLATE } }),
      this.prisma.match.count({ where: { status: MatchStatus.ACTIVE, OR: [
        { firstUserId: userId, secondUser: { isSynthetic: false } },
        { secondUserId: userId, firstUser: { isSynthetic: false } },
      ] } }),
    ]);
    return { likes, matches: matchedRows, messages: null as number | null };
  }

  async getMatches(userId: string, options: { page?: number; pageSize?: number } = {}) {
    const { skip, take } = paginationWindow(options);
    const rows = await this.prisma.match.findMany({
      where: { status: MatchStatus.ACTIVE, OR: [
        { firstUserId: userId, secondUser: { isSynthetic: false } },
        { secondUserId: userId, firstUser: { isSynthetic: false } },
      ] },
      orderBy: { updatedAt: 'desc' }, skip, take, select: { firstUserId: true, secondUserId: true },
    });
    const profiles = await this.getFeedForProfiles(userId, rows.map(row => row.firstUserId === userId ? row.secondUserId : row.firstUserId));
    const matchRows = await this.prisma.match.findMany({ where: { status: MatchStatus.ACTIVE, OR: [
      { firstUserId: userId, secondUser: { isSynthetic: false } },
      { secondUserId: userId, firstUser: { isSynthetic: false } },
    ] }, orderBy: { updatedAt: 'desc' }, skip, take, select: { id: true, firstUserId: true, secondUserId: true } });
    const matchIdByTarget = new Map(matchRows.map(row => [row.firstUserId === userId ? row.secondUserId : row.firstUserId, row.id]));
    return profiles.map(profile => ({ ...profile, matchId: matchIdByTarget.get(profile.id) }));
  }

  async getMatch(userId: string, matchId: string) {
    const match = await this.prisma.match.findFirst({ where: { id: matchId, status: MatchStatus.ACTIVE, OR: [
      { firstUserId: userId, secondUser: { isSynthetic: false } },
      { secondUserId: userId, firstUser: { isSynthetic: false } },
    ] } });
    if (!match) throw new NotFoundException('Match is not available.');
    const targetId = match.firstUserId === userId ? match.secondUserId : match.firstUserId;
    return { matchId: match.id, createdAt: match.createdAt, profile: await this.getProfile(userId, targetId) };
  }

  async unmatch(userId: string, matchId: string) {
    await this.assertGenuineActor(userId);
    await this.prisma.$transaction(async tx => {
      const match = await tx.match.findFirst({ where: { id: matchId, OR: [
        { firstUserId: userId, secondUser: { isSynthetic: false } },
        { secondUserId: userId, firstUser: { isSynthetic: false } },
      ] } });
      if (!match || match.status !== MatchStatus.ACTIVE) throw new NotFoundException('Active match is not available.');
      const pair = [match.firstUserId, match.secondUserId].sort().join(':');
      await acquireProfilePairLock(tx, pair);
      const updated = await tx.match.updateMany({ where: { id: match.id, status: MatchStatus.ACTIVE }, data: { status: MatchStatus.UNMATCHED, unmatchedBy: userId, unmatchedAt: new Date() } });
      if (updated.count !== 1) throw new ConflictException('Match status changed. Refresh and try again.');
      await this.archiveAndClearPairReactions(tx, match.firstUserId, match.secondUserId);
      await tx.notification.updateMany({ where: { matchId: match.id }, data: { readAt: new Date() } });
    });
    return { unmatched: true };
  }

  async getIncomingChocolates(userId: string, options: { page?: number; pageSize?: number } = {}) {
    const { skip, take } = paginationWindow(options);
    const reactions = await this.prisma.profileReaction.findMany({
      where: {
        targetId: userId,
        action: ProfileReactionType.CHOCOLATE,
        actor: { is: { isSynthetic: false, reactionsSent: { none: { targetId: userId, action: ProfileReactionType.CHOCOLATE } } } },
      },
      orderBy: { createdAt: 'desc' }, distinct: ['actorId'], skip, take, select: { actorId: true },
    });
    const profiles = await this.getFeedForProfiles(userId, reactions.map(row => row.actorId));
    const byId = new Map(profiles.map(profile => [profile.id, profile]));
    return reactions.flatMap(row => { const profile = byId.get(row.actorId); return profile ? [{ ...profile, reaction: ProfileReactionType.CHOCOLATE }] : []; });
  }

  async getIncomingLikes(userId: string, options: { page?: number; pageSize?: number } = {}) {
    return this.getIncomingChocolates(userId, options);
  }

  async getNotifications(userId: string, options: { page?: number; pageSize?: number } = {}) {
    const { skip, take } = paginationWindow(options);
    const blocks = await this.prisma.userBlock.findMany({ where: { OR: [{ blockerId: userId }, { blockedId: userId }] }, select: { blockerId: true, blockedId: true } });
    const hiddenActors = new Set(blocks.map(row => row.blockerId === userId ? row.blockedId : row.blockerId));
    const rows = await this.prisma.notification.findMany({
      where: { recipientId: userId }, orderBy: { createdAt: 'desc' }, skip, take,
      include: {
        actor: { select: { id: true, isSynthetic: true, profile: { select: { displayName: true } } } },
        match: { select: { firstUser: { select: { isSynthetic: true } }, secondUser: { select: { isSynthetic: true } } } },
      },
    });
    const maySeeLikeIdentity = this.hasPremium(userId);
    return Promise.all(rows.filter(row =>
      (!row.actorId || !hiddenActors.has(row.actorId))
      && !row.actor?.isSynthetic
      && (!row.match || (!row.match.firstUser.isSynthetic && !row.match.secondUser.isSynthetic)),
    ).map(async row => {
      const canSeeActor = Boolean(row.actorId && row.actor && !row.actor.isSynthetic && await this.visibility.canAccessProfile(userId, row.actorId));
      const maySeeIdentity = row.type === NotificationType.CHOCOLATE || row.type === NotificationType.MATCH || maySeeLikeIdentity;
      const visibleActor = canSeeActor && maySeeIdentity;
      return {
        id: row.id,
        type: row.type,
        read: Boolean(row.readAt),
        createdAt: row.createdAt,
        profileId: visibleActor ? row.actorId : null,
        actorName: visibleActor ? row.actor?.profile?.displayName ?? null : null,
        matchId: row.matchId,
      };
    }));
  }

  async markNotificationRead(userId: string, notificationId: string) {
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, recipientId: userId },
      select: {
        actor: { select: { isSynthetic: true } },
        match: { select: { firstUser: { select: { isSynthetic: true } }, secondUser: { select: { isSynthetic: true } } } },
      },
    });
    if (!notification || notification.actor?.isSynthetic || (notification.match && (notification.match.firstUser.isSynthetic || notification.match.secondUser.isSynthetic))) {
      return { read: false };
    }
    const result = await this.prisma.notification.updateMany({ where: { id: notificationId, recipientId: userId, readAt: null }, data: { readAt: new Date() } });
    return { read: result.count > 0 };
  }

  async blockUser(userId: string, targetId: string) {
    if (userId === targetId) throw new BadRequestException('You cannot block your own account.');
    await this.assertGenuineActor(userId);
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true, accountStatus: true, isSynthetic: true } });
    if (!target || target.accountStatus !== 'ACTIVE' || target.isSynthetic) throw new NotFoundException('Profile is not available.');
    const [firstUserId, secondUserId] = [userId, targetId].sort();
    await this.prisma.$transaction(async tx => {
      const pair = [firstUserId, secondUserId].join(':');
      await acquireProfilePairLock(tx, pair);
      await tx.userBlock.upsert({ where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } }, create: { blockerId: userId, blockedId: targetId }, update: {} });
      const matches = await tx.match.findMany({ where: { firstUserId, secondUserId, status: MatchStatus.ACTIVE }, select: { id: true } });
      if (matches.length) {
        await tx.match.updateMany({ where: { id: { in: matches.map(match => match.id) }, status: MatchStatus.ACTIVE }, data: { status: MatchStatus.UNMATCHED, unmatchedBy: userId, unmatchedAt: new Date() } });
        await tx.notification.updateMany({ where: { matchId: { in: matches.map(match => match.id) } }, data: { readAt: new Date() } });
      }
      await this.archiveAndClearPairReactions(tx, firstUserId, secondUserId);
    });
    return { blocked: true };
  }

  async unblockUser(userId: string, targetId: string) {
    await this.prisma.userBlock.deleteMany({ where: { blockerId: userId, blockedId: targetId } });
    return { blocked: false };
  }

  async getBlockedUsers(userId: string) {
    const rows = await this.prisma.userBlock.findMany({ where: { blockerId: userId }, orderBy: { createdAt: 'desc' }, include: { blocked: { select: { id: true, isSynthetic: true, profile: { select: { displayName: true } } } } } });
    return rows.filter(row => !row.blocked.isSynthetic).map(row => ({ id: row.blocked.id, name: row.blocked.profile?.displayName ?? 'Unavailable', createdAt: row.createdAt }));
  }

  async reportUser(userId: string, targetId: string, input: UserReportDto) {
    if (userId === targetId) throw new BadRequestException('You cannot report your own account.');
    await this.assertGenuineActor(userId);
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true, accountStatus: true, isSynthetic: true } });
    if (!target || target.accountStatus !== 'ACTIVE' || target.isSynthetic) throw new NotFoundException('Profile is not available.');
    const recent = await this.prisma.userReport.findFirst({ where: { reporterId: userId, reportedId: targetId, category: input.category, status: { in: [UserReportStatus.PENDING, UserReportStatus.REVIEWING] }, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } } });
    if (recent) return { reportId: recent.id, status: recent.status, duplicate: true };
    const report = await this.prisma.userReport.create({ data: { reporterId: userId, reportedId: targetId, category: input.category, description: input.description?.trim() || null } });
    return { reportId: report.id, status: report.status, duplicate: false };
  }

  async reviewReports(userId: string, options: { page?: number; pageSize?: number } = {}) {
    this.assertModerator(userId);
    const { skip, take } = paginationWindow(options);
    return this.prisma.userReport.findMany({ where: { status: { in: [UserReportStatus.PENDING, UserReportStatus.REVIEWING] } }, orderBy: { createdAt: 'asc' }, skip, take, select: { id: true, category: true, description: true, status: true, createdAt: true, reportedId: true, reporterId: true } });
  }

  async reviewReport(userId: string, reportId: string, input: ReviewReportDto) {
    this.assertModerator(userId);
    return this.prisma.$transaction(async tx => {
      const report = await tx.userReport.findUnique({ where: { id: reportId } });
      if (!report) throw new NotFoundException('Report not found.');
      const updated = await tx.userReport.update({ where: { id: reportId }, data: { status: input.status, reviewerId: userId, moderationNote: input.moderationNote?.trim() || null } });
      if (input.suspendReportedUser && input.status === 'RESOLVED') {
        const target = await tx.user.findUnique({ where: { id: report.reportedId }, select: { accountStatus: true } });
        if (target?.accountStatus !== 'PENDING_DELETION') {
          await tx.user.update({ where: { id: report.reportedId }, data: { accountStatus: 'SUSPENDED', tokenVersion: { increment: 1 } } });
          await tx.moderationAction.create({ data: { actorId: userId, targetId: report.reportedId, reportId, action: ModerationActionType.SUSPEND, reason: input.moderationNote?.trim() || `Resolved report ${reportId}.` } });
        }
      }
      return { id: updated.id, status: updated.status };
    });
  }

  async updateAccountStatus(userId: string, targetId: string, input: ModerationAccountStatusDto) {
    this.assertModerator(userId);
    if (userId === targetId) throw new BadRequestException('Moderators cannot change their own account status here.');
    return this.prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({ where: { id: targetId }, select: { id: true, accountStatus: true } });
      if (!target) throw new NotFoundException('Account not found.');
      if (target.accountStatus === 'PENDING_DELETION') throw new ConflictException('A pending deletion account cannot be restored through moderation.');
      if (target.accountStatus === input.status) return { status: target.accountStatus, changed: false };
      const updated = await tx.user.update({ where: { id: targetId }, data: { accountStatus: input.status, tokenVersion: { increment: 1 } } });
      await tx.moderationAction.create({ data: { actorId: userId, targetId, action: input.status === 'SUSPENDED' ? ModerationActionType.SUSPEND : ModerationActionType.RESTORE, reason: input.reason.trim() } });
      return { status: updated.accountStatus, changed: true };
    });
  }

  private assertModerator(userId: string) {
    const ids = (process.env.CHOCOLATE_MODERATOR_USER_IDS ?? '').split(',').map(value => value.trim()).filter(Boolean);
    if (!ids.includes(userId)) throw new NotFoundException('Moderation resource is not available.');
  }

  private async archiveAndClearPairReactions(tx: Prisma.TransactionClient, firstUserId: string, secondUserId: string) {
    const reactions = await tx.profileReaction.findMany({
      where: { action: { in: [ProfileReactionType.LIKE, ProfileReactionType.SUPER_LIKE, ProfileReactionType.CHOCOLATE] }, OR: [
        { actorId: firstUserId, targetId: secondUserId }, { actorId: secondUserId, targetId: firstUserId },
      ] }, select: { actorId: true, targetId: true, action: true, createdAt: true },
    });
    if (reactions.length) await tx.profileReactionHistory.createMany({ data: reactions });
    await tx.profileReaction.deleteMany({ where: { action: { in: [ProfileReactionType.LIKE, ProfileReactionType.SUPER_LIKE, ProfileReactionType.CHOCOLATE] }, OR: [
      { actorId: firstUserId, targetId: secondUserId }, { actorId: secondUserId, targetId: firstUserId },
    ] } });
  }

  private hasPremium(userId: string) {
    // Fail closed until an entitlement provider is configured. IDs are supplied
    // by the existing account administrator; no payment or billing is performed here.
    return (process.env.CHOCOLATE_PREMIUM_USER_IDS ?? '').split(',').map(value => value.trim()).includes(userId);
  }

  private async assertGenuineTarget(targetId: string) {
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { accountStatus: true, isSynthetic: true } });
    if (!target || target.accountStatus !== 'ACTIVE' || target.isSynthetic) throw new NotFoundException('Profile is not available.');
  }

  private async assertGenuineActor(userId: string) {
    const actor = await this.prisma.user.findUnique({ where: { id: userId }, select: { isSynthetic: true } });
    if (actor?.isSynthetic) throw new ForbiddenException('Synthetic accounts cannot interact with profiles.');
  }

  async getSaved(userId: string, options: { page?: number; pageSize?: number } = {}) {
    const { skip, take } = paginationWindow(options);
    const visibleEnd = skip + take;
    const allowed: string[] = [];
    let savedRowsScanned = 0;
    while (allowed.length < visibleEnd) {
      const rows = await this.prisma.savedProfile.findMany({
        where: { ownerId: userId }, select: { targetId: true },
        orderBy: [{ createdAt: 'desc' }, { targetId: 'asc' }],
        skip: savedRowsScanned, take,
      });
      if (!rows.length) break;
      for (const row of rows) {
        if (await this.visibility.canAccessProfile(userId, row.targetId)) allowed.push(row.targetId);
      }
      savedRowsScanned += rows.length;
      if (rows.length < take) break;
    }
    return this.getFeedForProfiles(userId, allowed.slice(skip, visibleEnd));
  }

  async replaceContacts(userId: string, contacts: string[]) {
    const digests = this.visibility.contactDigests(contacts);
    await this.prisma.$transaction(async tx => {
      await tx.profileContactHash.deleteMany({ where: { userId } });
      if (digests.length) await tx.profileContactHash.createMany({ data: digests.map(digest => ({ userId, digest })) });
    });
    return { stored: digests.length };
  }

  private async getFeedForProfiles(userId: string, ids: string[]) {
    const results: Awaited<ReturnType<DiscoveryService['getProfile']>>[] = [];
    for (const id of ids) {
      try { results.push(await this.getProfile(userId, id)); } catch { /* Privacy changes hide profiles immediately. */ }
    }
    if (!results.length) return results;
    const synthetic = await this.prisma.user.findMany({ where: { id: { in: results.map(profile => profile.id) }, isSynthetic: true }, select: { id: true } });
    const syntheticIds = new Set(synthetic.map(user => user.id));
    return results.map(profile => syntheticIds.has(profile.id) ? { ...profile, cardMarker: 'Ⓢ' as const } : profile);
  }

  private async getStoredPoint(table: 'ProfileGeoLocation' | 'DiscoverySearchPreference', userId: string): Promise<GeoPoint | null> {
    const rows = table === 'ProfileGeoLocation'
      ? await this.prisma.$queryRaw<Array<GeoPoint & { radiusKm: number }>>`SELECT ROUND(ST_Y("location"::geometry)::numeric, 2)::float8 AS latitude, ROUND(ST_X("location"::geometry)::numeric, 2)::float8 AS longitude, "areaLabel", "radiusKm" FROM "ProfileGeoLocation" WHERE "userId" = ${userId}::uuid AND "location" IS NOT NULL`
      : await this.prisma.$queryRaw<Array<GeoPoint & { radiusKm: number }>>`SELECT ROUND(ST_Y("location"::geometry)::numeric, 2)::float8 AS latitude, ROUND(ST_X("location"::geometry)::numeric, 2)::float8 AS longitude, "areaLabel", "radiusKm" FROM "DiscoverySearchPreference" WHERE "userId" = ${userId}::uuid AND "location" IS NOT NULL`;
    return rows[0] ?? null;
  }

  private async getViewerContactValues(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, mobileNumber: true } });
    return user ? [user.email, user.mobileNumber] : [];
  }

  private assertRadius(radius: number) {
    if (!ALLOWED_RADII.includes(radius)) throw new BadRequestException('Radius must be 5, 10, 25, 50 or 100 km.');
  }
}

function calculateAge(dateOfBirth: Date): number {
  const now = new Date();
  let age = now.getFullYear() - dateOfBirth.getFullYear();
  if (now.getMonth() < dateOfBirth.getMonth() || (now.getMonth() === dateOfBirth.getMonth() && now.getDate() < dateOfBirth.getDate())) age -= 1;
  return age;
}

function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function emptyCompatibilityData(): ProfileCompatibilityData {
  return { interests: [], lifestyles: [], values: [], conversationStyles: [], languages: [] };
}

function emptyCompatibilityResult(): ProfileCompatibilityResult {
  return {
    compatibilityPercentage: null,
    compatibilityStatus: 'insufficient_information',
    compatibilityDimensions: {
      interests: { percentage: null, status: 'insufficient_information' },
      lifestyle: { percentage: null, status: 'insufficient_information' },
      values: { percentage: null, status: 'insufficient_information' },
      conversationStyles: { percentage: null, status: 'insufficient_information' },
      languages: { percentage: null, status: 'insufficient_information' },
    },
    dimensionCoverage: { availableDimensions: 0, totalDimensions: 5, percentage: 0 },
    evidenceCoveragePercentage: 0,
    scoreVersion: PROFILE_COMPATIBILITY_VERSION,
  };
}

function paginationWindow(options: { page?: number; pageSize?: number }) {
  const page = Math.max(0, Math.min(options.page ?? 0, 9));
  const take = Math.max(1, Math.min(options.pageSize ?? 30, 30));
  return { skip: page * take, take };
}

function validateAreaExclusionZone(zone: AreaExclusionZoneDto) {
  if (!Number.isInteger(zone.radiusKm) || zone.radiusKm < 1 || zone.radiusKm > 25) {
    throw new BadRequestException('Area Exclusion zone radius must be between 1 and 25 km.');
  }
  for (const latitude of [zone.latitude]) {
    if (latitude !== undefined && latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
      throw new BadRequestException('Area Exclusion zone latitude is invalid.');
    }
  }
  for (const longitude of [zone.longitude]) {
    if (longitude !== undefined && longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
      throw new BadRequestException('Area Exclusion zone longitude is invalid.');
    }
  }
}
