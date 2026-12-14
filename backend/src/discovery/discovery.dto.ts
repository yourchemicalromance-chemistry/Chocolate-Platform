import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsLatitude, IsLongitude, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { ProfileReactionType } from '../generated/prisma/client.js';
import { DISCOVERY_MODES } from '../profile/dto/update-discovery-modes.dto.js';
import { DATING_INTENTS, type DatingIntent } from '../profile/dto/update-intents.dto.js';
import { GENDERS, INTERESTS, LIFESTYLES } from '../profile/dto/profile-onboarding.dto.js';

export class UpdatePrivacySettingsDto {
  @IsOptional() @IsBoolean() contactLockEnabled?: boolean;
  @IsOptional() @IsBoolean() neighbourhoodLockEnabled?: boolean;
  @IsOptional() @IsBoolean() areaExclusionEnabled?: boolean;
  @IsOptional() @IsBoolean() undiscoverableEnabled?: boolean;
  @IsOptional() @IsBoolean() showSexualOrientation?: boolean;
  @IsOptional() @IsString() @MaxLength(120) excludedArea?: string | null;
  @IsOptional() @Type(() => Number) @IsLatitude() excludedLatitude?: number | null;
  @IsOptional() @Type(() => Number) @IsLongitude() excludedLongitude?: number | null;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => AreaExclusionZoneDto) areaExclusionZones?: AreaExclusionZoneDto[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(10000) @IsString({ each: true }) @MaxLength(320, { each: true }) contacts?: string[];
}

export class AreaExclusionZoneDto {
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsString() @MaxLength(120) areaLabel?: string | null;
  @IsOptional() @Type(() => Number) @IsLatitude() latitude?: number | null;
  @IsOptional() @Type(() => Number) @IsLongitude() longitude?: number | null;
  @Type(() => Number) @IsInt() @Min(1) @Max(25) radiusKm!: number;
}

export class ReplaceContactHashesDto {
  @IsArray() @ArrayUnique() @ArrayMaxSize(10000) @IsString({ each: true }) @MaxLength(320, { each: true })
  contacts!: string[];
}

export class NearbyDiscoveryDto {
  @Type(() => Number) @IsLatitude() latitude!: number;
  @Type(() => Number) @IsLongitude() longitude!: number;
  @IsOptional() @IsString() @MaxLength(120) areaLabel?: string;
  @Type(() => Number) @IsInt() @IsIn([5, 10, 25, 50, 100]) radiusKm!: number;
}

export class LocationSearchDto extends NearbyDiscoveryDto {
  @IsString() @MinLength(2) @MaxLength(120) locationLabel!: string;
}

export class ProfileActionDto {
  @IsIn([ProfileReactionType.LIKE, ProfileReactionType.CHOCOLATE, ProfileReactionType.PASS, ProfileReactionType.VIEW])
  action!: ProfileReactionType;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(GENDERS.length) @IsIn(GENDERS, { each: true }) genderIdentities?: typeof GENDERS[number][];
  @IsOptional() @IsBoolean() genderFilterApplied?: boolean;
}

export class DiscoveryFeedQueryDto {
  @IsIn(DISCOVERY_MODES) mode!: (typeof DISCOVERY_MODES)[number];
  @IsOptional() @IsIn(DATING_INTENTS) intent?: DatingIntent;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) query?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(18) @Max(100) minAge?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(18) @Max(100) maxAge?: number;
  @IsOptional() @IsString() @MaxLength(60) genderIdentity?: string;
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.split(',').filter(Boolean) : value) @IsArray() @ArrayUnique() @ArrayMaxSize(GENDERS.length) @IsIn(GENDERS, { each: true }) genderIdentities?: typeof GENDERS[number][];
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() genderFilterApplied?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(999) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) pageSize = 30;
}

export class DiscoveryGenderFilterQueryDto {
  @IsOptional() @Transform(({ value }) => typeof value === 'string' ? value.split(',').filter(Boolean) : value) @IsArray() @ArrayUnique() @ArrayMaxSize(GENDERS.length) @IsIn(GENDERS, { each: true }) genderIdentities?: typeof GENDERS[number][];
  @IsOptional() @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value) @IsBoolean() genderFilterApplied?: boolean;
}

export class CreateDiscoveryFeedSnapshotDto {
  @IsIn(DISCOVERY_MODES) mode!: (typeof DISCOVERY_MODES)[number];
  @IsOptional() @IsIn(DATING_INTENTS) intent?: DatingIntent;
  @IsOptional() @Type(() => Number) @IsInt() @Min(18) @Max(100) minAge?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(18) @Max(100) maxAge?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) pageSize = 30;
  @IsIn(['resume', 'refresh']) action!: 'resume' | 'refresh';
  @IsString() @MinLength(16) @MaxLength(64) requestId!: string;
}

export class ContinueDiscoveryFeedSnapshotDto {
  @IsString() @MinLength(16) @MaxLength(128) cursor!: string;
}

export class DiscoveryFeedSnapshotPositionDto {
  @IsUUID() profileId!: string;
  @Type(() => Number) @IsInt() @Min(1) positionRevision!: number;
}

export class UpdateBrowsePreferencesDto {
  @Type(() => Number) @IsInt() @Min(18) @Max(100) minAge!: number;
  @Type(() => Number) @IsInt() @Min(18) @Max(100) maxAge!: number;
  @IsArray() @ArrayUnique() @ArrayMaxSize(INTERESTS.length) @IsIn(INTERESTS, { each: true }) interests!: typeof INTERESTS[number][];
  @IsArray() @ArrayUnique() @ArrayMaxSize(LIFESTYLES.length) @IsIn(LIFESTYLES, { each: true }) lifestyles!: typeof LIFESTYLES[number][];
}

export class DirectUserSearchDto {
  @IsString() @MaxLength(80) query!: string;
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(GENDERS.length) @IsIn(GENDERS, { each: true }) genderIdentities?: typeof GENDERS[number][];
  @IsOptional() @IsBoolean() genderFilterApplied?: boolean;
}

export class DiscoveryPaginationDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(999) page = 0;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) pageSize = 30;
}

export class UserReportDto {
  @IsIn(['HARASSMENT', 'FAKE_PROFILE', 'INAPPROPRIATE_CONTENT', 'UNDERAGE', 'SPAM', 'SAFETY_CONCERN', 'OTHER'])
  category!: 'HARASSMENT' | 'FAKE_PROFILE' | 'INAPPROPRIATE_CONTENT' | 'UNDERAGE' | 'SPAM' | 'SAFETY_CONCERN' | 'OTHER';
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
}

export class ReviewReportDto {
  @IsIn(['REVIEWING', 'RESOLVED', 'DISMISSED']) status!: 'REVIEWING' | 'RESOLVED' | 'DISMISSED';
  @IsOptional() @IsString() @MaxLength(2000) moderationNote?: string;
  @IsOptional() @IsBoolean() suspendReportedUser?: boolean;
}

export class ModerationAccountStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED']) status!: 'ACTIVE' | 'SUSPENDED';
  @IsString() @MinLength(5) @MaxLength(1000) reason!: string;
}
