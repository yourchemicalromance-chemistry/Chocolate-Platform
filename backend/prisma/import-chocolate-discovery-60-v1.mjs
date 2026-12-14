#!/usr/bin/env node
// Trusted operational importer. It is run manually inside the backend container;
// no HTTP route is registered for this capability.
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

const BATCH = 'chocolate-discovery-60-v1';
const EXPECTED_USERS = 60;
const EXPECTED_PHOTOS = 120;
const MANIFEST_PATH = process.argv.find(arg => arg.startsWith('--manifest='))?.slice('--manifest='.length) ?? '/tmp/profiles-chocolate-discovery-60-v1.json';
const PHASE = process.argv.includes('--profiles') ? 'profiles' : process.argv.includes('--photos') ? 'photos' : null;
const MEDIA_ROOT = process.env.MEDIA_STORAGE_ROOT || '/srv/chocolate-media';
const PHOTO_ROOT = path.join(MEDIA_ROOT, 'photos');
const CHECKPOINT_PATH = path.join(PHOTO_ROOT, BATCH, '.import-checkpoint.json');
const SUPPORTED_GENDERS = new Set(['Man', 'Woman', 'Non-binary', 'Genderqueer', 'Another identity']);
const SUPPORTED_ORIENTATIONS = new Set(['HETEROSEXUAL', 'GAY', 'LESBIAN', 'BISEXUAL', 'PANSEXUAL', 'ASEXUAL', 'QUEER', 'QUESTIONING', 'ANOTHER', 'PREFER_NOT_TO_SAY']);
const SUPPORTED_MEETING = new Set(['Women', 'Men', 'Non-binary People', 'Everyone', 'Prefer not to say']);
const SUPPORTED_INTENTS = new Set(['serious', 'casual', 'flirting', 'exploring', 'marriage']);
const SUPPORTED_MODES = new Set(['algorithmic', 'browse', 'kismat']);
const SUPPORTED_PROMPTS = new Set(['A little thing that makes me happy...', 'My ideal weekend looks like...', "Something I'd love to share with someone..."]);

function fail(message) { throw new Error(message); }
function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function deterministicUuid(key) {
  const bytes = createHash('sha256').update(`${BATCH}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function dateAge(dob, ref) {
  const birth = new Date(`${dob}T00:00:00.000Z`);
  let age = ref.getUTCFullYear() - birth.getUTCFullYear();
  if (ref.getUTCMonth() < birth.getUTCMonth() || (ref.getUTCMonth() === birth.getUTCMonth() && ref.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}
function checkSet(values, label, allowed) {
  if (!Array.isArray(values) || !values.length || new Set(values).size !== values.length || values.some(value => !allowed.has(value))) {
    fail(`Manifest has invalid ${label} values.`);
  }
}

function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) fail('A source photograph is not a complete JPEG.');
  const frames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if (frames.has(marker)) return { height: bytes.readUInt16BE(offset + 3), width: bytes.readUInt16BE(offset + 5) };
    offset += length;
  }
  fail('A source photograph has no valid JPEG frame.');
}

async function readAndValidateManifest() {
  const doc = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  if (doc.syntheticBatchId !== BATCH || !Array.isArray(doc.profiles) || doc.profiles.length !== EXPECTED_USERS) fail('Manifest batch or 60-profile count is invalid.');
  const refs = new Set(); const ids = new Set(); const emails = new Set(); const mobiles = new Set(); const names = new Set(); const imageHashes = new Set(); const photoPaths = new Set();
  const cities = { Delhi: 0, Noida: 0, Ghaziabad: 0, Gurugram: 0 };
  const genders = { Man: 0, Woman: 0, 'Non-binary': 0, Genderqueer: 0, 'Another identity': 0 };
  const refDate = new Date(`${doc.adultReferenceDate}T00:00:00.000Z`);
  if (!Number.isFinite(refDate.getTime())) fail('Manifest adult reference date is invalid.');
  let photoCount = 0;
  const files = [];
  for (const item of doc.profiles) {
    const user = item.user; const profile = item.profile; const location = item.location;
    if (item.syntheticBatchId !== BATCH || !item.syntheticRefId || item.userId !== user?.id || profile?.userId !== user?.id || user?.isSynthetic !== true) fail('Manifest ownership or synthetic marker is inconsistent.');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) fail('Manifest has an invalid UUID.');
    for (const [set, value, label] of [[ids, user.id, 'UUID'], [emails, user.email, 'email'], [mobiles, user.mobileNumber, 'mobile'], [refs, item.syntheticRefId, 'synthetic reference'], [names, profile.displayName, 'display name']]) {
      if (!value || set.has(value)) fail(`Manifest has a missing or duplicate ${label}.`);
      set.add(value);
    }
    if (!user.email.endsWith('.invalid') || !/^\+91-00000-\d{5}$/.test(user.mobileNumber) || user.emailVerified || user.mobileVerified || user.passwordHash !== null || !user.is18PlusDeclared || user.accountStatus !== 'ACTIVE') fail(`${item.syntheticRefId} has unsafe synthetic account settings.`);
    if (dateAge(user.dateOfBirth, refDate) < 18 || dateAge(user.dateOfBirth, new Date()) < 18 || user.age !== dateAge(user.dateOfBirth, refDate)) fail(`${item.syntheticRefId} is not an adult on the import date.`);
    if (!SUPPORTED_GENDERS.has(profile.genderIdentity) || !SUPPORTED_ORIENTATIONS.has(profile.sexualOrientation) || profile.showSexualOrientation !== false) fail(`${item.syntheticRefId} has unsupported identity or orientation privacy data.`);
    checkSet(profile.interestedIn, 'meeting preference', SUPPORTED_MEETING);
    checkSet(profile.languages, 'language', new Set(['English', 'Hindi', 'Bengali', 'Tamil', 'Telugu', 'Marathi', 'Gujarati', 'Kannada', 'Urdu', 'Other']));
    checkSet(profile.interests, 'interest', new Set(['Music', 'Travel', 'Fitness', 'Food', 'Movies', 'Books', 'Art', 'Gaming', 'Nature', 'Technology', 'Pets', 'Spirituality']));
    checkSet(profile.lifestyles, 'lifestyle', new Set(['Active', 'Relaxed', 'Social', 'Homebody', 'Adventurous', 'Balanced', 'Career-focused']));
    checkSet(profile.values, 'value', new Set(['Honesty', 'Emotional connection', 'Humour', 'Ambition', 'Family', 'Kindness', 'Stability', 'Adventure', 'Intellectual chemistry', 'Affection']));
    checkSet(profile.conversationStyles, 'conversation style', new Set(['Deep conversations', 'Playful banter', 'Spontaneous chats', 'Meaningful topics', 'Light and fun', 'A bit of everything']));
    if (!profile.bio?.trim() || profile.bio.length > 300 || !SUPPORTED_PROMPTS.has(profile.selectedPrompt) || !profile.promptAnswer?.trim() || profile.promptAnswer.length > 300
      || !Array.isArray(item.datingIntents) || !item.datingIntents.length || new Set(item.datingIntents).size !== item.datingIntents.length
      || item.datingIntents.some(intent => !SUPPORTED_INTENTS.has(intent)) || !SUPPORTED_MODES.has(item.discoveryMode)) fail(`${item.syntheticRefId} is missing profile or discovery fields.`);
    if (!location?.neighborhood || location.country !== 'India' || !Object.hasOwn(cities, location.city) || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
      || location.latitude < -90 || location.latitude > 90 || location.longitude < -180 || location.longitude > 180) fail(`${item.syntheticRefId} has invalid location data.`);
    cities[location.city] += 1; genders[profile.genderIdentity] += 1;
    if (!Array.isArray(item.photos) || item.photos.length !== 2) fail(`${item.syntheticRefId} must have exactly two photo slots.`);
    const slots = [...item.photos].sort((a, b) => a.slot - b.slot);
    if (slots[0].slot !== 1 || slots[0].position !== 0 || slots[0].isMain !== true || slots[1].slot !== 2 || slots[1].position !== 1 || slots[1].isMain !== false) fail(`${item.syntheticRefId} photo ordering is invalid.`);
    for (const photo of slots) {
      photoCount += 1;
      const relative = photo.relativePath;
      if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || photoPaths.has(relative)) fail('Manifest photo path is unsafe or duplicated.');
      photoPaths.add(relative);
      if (!/^[a-f0-9]{64}$/i.test(photo.generation?.sha256 || '') || imageHashes.has(photo.generation.sha256)) fail('Manifest photograph hashes are invalid or duplicated.');
      imageHashes.add(photo.generation.sha256);
      const bytes = await readFile(path.join(PHOTO_ROOT, relative));
      const dimensions = jpegDimensions(bytes);
      if (bytes.length !== photo.sizeBytes || sha256(bytes) !== photo.generation.sha256 || dimensions.width !== photo.width || dimensions.height !== photo.height || dimensions.width !== 512 || dimensions.height !== 512) fail(`${item.syntheticRefId} photo slot ${photo.slot} failed source validation.`);
      files.push({ item, photo, bytes });
    }
  }
  if (photoCount !== EXPECTED_PHOTOS || imageHashes.size !== EXPECTED_PHOTOS || Object.values(cities).some(count => count !== 15) || JSON.stringify(genders) !== JSON.stringify({ Man: 25, Woman: 15, 'Non-binary': 8, Genderqueer: 6, 'Another identity': 6 })) fail('Manifest distributions or photograph count are invalid.');
  return { doc, profiles: doc.profiles, files };
}

async function checkpointStore(manifestHash) {
  const base = { batchId: BATCH, manifestHash, profilePhase: false, usersCreated: 0, profilesCreated: 0, profiles: {}, photos: {}, lastError: null };
  let state;
  try { state = JSON.parse(await readFile(CHECKPOINT_PATH, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; state = base; }
  if (state.batchId !== BATCH || state.manifestHash !== manifestHash) fail('Import checkpoint belongs to a different batch or manifest revision.');
  const save = async () => {
    await mkdir(path.dirname(CHECKPOINT_PATH), { recursive: true, mode: 0o750 });
    const temporary = `${CHECKPOINT_PATH}.${randomUUID()}.tmp`;
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(`${JSON.stringify(state, null, 2)}\n`); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, CHECKPOINT_PATH);
    await chmod(CHECKPOINT_PATH, 0o600);
  };
  return { state, save };
}

async function assertProductionDatabase(prisma) {
  const rows = await prisma.$queryRaw`SELECT current_database() AS name`;
  const url = new URL(process.env.DATABASE_URL);
  if (rows[0]?.name !== 'defaultdb' || url.hostname !== 'chocolate-postgres-chemicalromance2026.i.aivencloud.com' || url.pathname !== '/defaultdb') fail('Refusing a non-pinned production database target.');
}

async function accountCollisionState(prisma, profiles) {
  const users = profiles.map(item => item.user);
  const refs = profiles.map(item => item.syntheticRefId);
  const rows = await prisma.user.findMany({
    where: { OR: [
      { id: { in: users.map(user => user.id) } },
      { email: { in: users.map(user => user.email) } },
      { mobileNumber: { in: users.map(user => user.mobileNumber) } },
      { syntheticRefId: { in: refs } },
      { syntheticBatchId: BATCH },
    ] },
    select: { id: true, email: true, mobileNumber: true, isSynthetic: true, syntheticBatchId: true, syntheticRefId: true, fullName: true, dateOfBirth: true },
  });
  const byRef = new Map(profiles.map(item => [item.syntheticRefId, item]));
  const existingRefs = new Set();
  for (const row of rows) {
    const item = byRef.get(row.syntheticRefId);
    const isExpected = item && row.id === item.user.id && row.email === item.user.email && row.mobileNumber === item.user.mobileNumber
      && row.fullName === item.user.fullName && row.isSynthetic === true && row.syntheticBatchId === BATCH
      && row.dateOfBirth.toISOString().slice(0, 10) === item.user.dateOfBirth;
    if (!isExpected) fail('Production collision found; no account import was started.');
    existingRefs.add(row.syntheticRefId);
  }
  if (rows.filter(row => row.syntheticBatchId === BATCH).length !== existingRefs.size) fail('Batch contains unexpected or duplicate synthetic references.');
  return { rows, existingRefs };
}

async function importProfiles(runtime, manifest, checkpoint) {
  const { prisma, profileService, discoveryService } = runtime;
  const profiles = manifest.profiles;
  let createdUsers = 0;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${BATCH}:import`}, 0))::text AS locked`;
    const state = await accountCollisionState(tx, profiles);
    const missing = profiles.filter(item => !state.existingRefs.has(item.syntheticRefId));
    if (missing.length) {
      const now = new Date();
      await tx.user.createMany({ data: missing.map(item => ({
        id: item.user.id, fullName: item.user.fullName, email: item.user.email, mobileNumber: item.user.mobileNumber,
        dateOfBirth: new Date(`${item.user.dateOfBirth}T00:00:00.000Z`), passwordHash: null, tokenVersion: 0,
        emailVerified: false, mobileVerified: false, googleSubject: null, is18PlusDeclared: true,
        ageDeclarationAt: new Date(item.user.ageDeclarationAt), accountStatus: 'ACTIVE', isSynthetic: true,
        syntheticBatchId: BATCH, syntheticRefId: item.syntheticRefId, deletionRequestedAt: null,
        deletionScheduledAt: null, createdAt: now, updatedAt: now,
      })) });
      createdUsers = missing.length;
    }
  }, { maxWait: 10000, timeout: 60000 });
  checkpoint.state.usersCreated = EXPECTED_USERS;
  await checkpoint.save();

  for (const item of profiles) {
    const id = item.user.id;
    const progress = checkpoint.state.profiles[item.syntheticRefId] ?? { status: 'pending', sections: {} };
    progress.status = 'in-progress'; checkpoint.state.profiles[item.syntheticRefId] = progress;
    await checkpoint.save();
    await profileService.updateBasics(id, {
      displayName: item.profile.displayName,
      genderIdentity: item.profile.genderIdentity,
      sexualOrientation: item.profile.sexualOrientation,
      interestedIn: item.profile.interestedIn,
    }); progress.sections.basics = true; await checkpoint.save();
    await profileService.updateStory(id, {
      bio: item.profile.bio,
      selectedPrompt: item.profile.selectedPrompt,
      promptAnswer: item.profile.promptAnswer,
      languages: item.profile.languages,
    }); progress.sections.story = true; await checkpoint.save();
    await profileService.updateChemistry(id, {
      interests: item.profile.interests,
      lifestyles: item.profile.lifestyles,
      values: item.profile.values,
      conversationStyles: item.profile.conversationStyles,
    }); progress.sections.chemistry = true; await checkpoint.save();
    await profileService.saveIntents(id, item.datingIntents);
    progress.sections.intents = true; await checkpoint.save();
    await profileService.saveDiscoveryModes(id, item.discoveryMode);
    progress.sections.discoveryMode = true; await checkpoint.save();
    await discoveryService.updatePrivacySettings(id, { showSexualOrientation: false });
    progress.sections.orientationPrivate = true; await checkpoint.save();
    const latitude = Math.round(item.location.latitude * 100) / 100;
    const longitude = Math.round(item.location.longitude * 100) / 100;
    const area = `${item.location.neighborhood}, ${item.location.city}`.slice(0, 120);
    await prisma.$executeRaw`
      INSERT INTO "ProfileGeoLocation" ("userId", "location", "areaLabel", "radiusKm", "updatedAt")
      VALUES (${id}::uuid, ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography, ${area}, 25, NOW())
      ON CONFLICT ("userId") DO UPDATE SET "location"=EXCLUDED."location", "areaLabel"=EXCLUDED."areaLabel", "radiusKm"=EXCLUDED."radiusKm", "updatedAt"=NOW()
    `;
    progress.sections.location = true; progress.status = 'ready'; await checkpoint.save();
  }

  const result = await verifyProfilePhase(prisma, profiles);
  if (result.users !== EXPECTED_USERS || result.profiles !== EXPECTED_USERS || result.privateOrientation !== EXPECTED_USERS) fail('Profile phase did not verify all 60 owned profiles and private orientations.');
  checkpoint.state.profilePhase = true;
  checkpoint.state.profilesCreated = result.profiles;
  checkpoint.state.lastError = null;
  await checkpoint.save();
  return { createdUsers, ...result };
}

async function verifyProfilePhase(prisma, profiles) {
  const ids = profiles.map(item => item.user.id);
  const users = await prisma.user.findMany({ where: { id: { in: ids }, isSynthetic: true, syntheticBatchId: BATCH }, select: { id: true, syntheticRefId: true, profile: { select: { userId: true } } } });
  const profileRows = await prisma.profile.findMany({ where: { userId: { in: ids } }, include: { interestedIn: true, languages: true, interests: true, lifestyles: true, values: true, conversationStyles: true, owner: { select: { isSynthetic: true, syntheticBatchId: true, syntheticRefId: true, privacySettings: { select: { showSexualOrientation: true } } } } } });
  const privateOrientation = profileRows.filter(profile => profile.owner.privacySettings?.showSexualOrientation === false).length;
  const completeFields = profileRows.every(profile => profile.displayName && profile.genderIdentity && profile.sexualOrientation && profile.bio && profile.selectedPrompt && profile.promptAnswer
    && profile.interestedIn.length && profile.languages.length && profile.interests.length && profile.lifestyles.length && profile.values.length && profile.conversationStyles.length
    && profile.owner.isSynthetic && profile.owner.syntheticBatchId === BATCH && Boolean(profile.owner.syntheticRefId));
  if (!completeFields) fail('One or more batch profiles is incomplete or owned by a different synthetic account.');
  return { users: users.length, profiles: profileRows.length, privateOrientation, profileFieldsComplete: completeFields };
}

async function checkpointPhotoAssociation(runtime, item, photo, checkpoint) {
  const { prisma, profileService } = runtime;
  const slotKey = `${item.syntheticRefId}:photo-${String(photo.slot).padStart(2, '0')}`;
  let record = checkpoint.state.photos[slotKey] ?? { status: 'pending', attempt: 0, reservationId: null, assetId: null, profilePhotoId: null };
  checkpoint.state.photos[slotKey] = record;
  const associated = record.assetId ? await prisma.profilePhoto.findUnique({ where: { assetId: record.assetId }, include: { asset: true } }) : null;
  if (associated) {
    if (associated.userId !== item.user.id || associated.position !== photo.position || associated.isMain !== photo.isMain || associated.asset.processingStatus !== 'READY') fail(`${slotKey} existing association conflicts with the manifest.`);
    record = { ...record, status: 'associated', profilePhotoId: associated.id, assetId: associated.assetId, processingStatus: 'READY', position: associated.position, isMain: associated.isMain };
    checkpoint.state.photos[slotKey] = record; await checkpoint.save();
    return record;
  }

  const source = await readFile(path.join(PHOTO_ROOT, photo.relativePath));
  if (source.length !== photo.sizeBytes || sha256(source) !== photo.generation.sha256) fail(`${slotKey} source changed after preflight.`);
  let asset = record.assetId ? await prisma.mediaAsset.findUnique({ where: { id: record.assetId } }) : null;
  if (!asset && record.reservationId) asset = await prisma.mediaAsset.findUnique({ where: { reservationId: record.reservationId } });
  if (asset && (asset.userId !== item.user.id || asset.type !== 'PROFILE_PHOTO')) fail(`${slotKey} media ownership does not match the profile owner.`);
  if (asset?.processingStatus === 'READY') {
    record.assetId = asset.id; record.processingStatus = 'READY'; record.status = 'ready'; await checkpoint.save();
  } else {
    let reservation = record.reservationId
      ? await prisma.mediaStorageReservation.findUnique({ where: { id: record.reservationId }, select: { status: true, expiresAt: true } })
      : null;
    if (record.reservationId) {
      if (reservation?.status === 'RECEIVING') fail(`${slotKey} upload is still processing; resume after the media reservation worker reconciles it.`);
      if (reservation && !['ACTIVE', 'COMMITTED'].includes(reservation.status) || (reservation?.status === 'ACTIVE' && reservation.expiresAt <= new Date())) {
        record = { status: 'retrying', attempt: (record.attempt ?? 0) + 1, reservationId: null, assetId: null, profilePhotoId: null };
        checkpoint.state.photos[slotKey] = record; await checkpoint.save(); asset = null; reservation = null;
      }
    }
    const shouldReserve = !record.reservationId || (!reservation && !asset);
    if (shouldReserve) {
      if (!record.reservationId) {
        record.reservationId = deterministicUuid(`${item.syntheticRefId}:photo-${photo.slot}:attempt-${record.attempt ?? 0}:reservation`);
        record.assetId = deterministicUuid(`${item.syntheticRefId}:photo-${photo.slot}:attempt-${record.attempt ?? 0}:asset`);
        record.status = 'reserving';
        checkpoint.state.photos[slotKey] = record;
        await checkpoint.save();
      }
      const result = await runtime.media.reserveSyntheticBatchUpload(
        runtime.capability, item.user.id, BATCH,
        { mediaType: 'PROFILE_PHOTO', contentLength: source.length, reservationId: record.reservationId, assetId: record.assetId },
      );
      if (record.reservationId !== result.reservationId || record.assetId !== result.assetId) fail(`${slotKey} reservation idempotency check failed.`);
      record.status = 'reserved';
      checkpoint.state.photos[slotKey] = record; await checkpoint.save();
      asset = await prisma.mediaAsset.findUnique({ where: { id: result.assetId } });
    }
    if (!asset || asset.processingStatus !== 'READY') {
      await runtime.media.receiveUpload(item.user.id, record.reservationId, source.length, Readable.from([source]));
      asset = await prisma.mediaAsset.findUnique({ where: { reservationId: record.reservationId } });
    }
    if (!asset || asset.id !== record.assetId || asset.userId !== item.user.id || asset.type !== 'PROFILE_PHOTO' || asset.processingStatus !== 'READY') fail(`${slotKey} media pipeline did not produce an owned READY photo asset.`);
    record.status = 'ready'; record.processingStatus = asset.processingStatus; record.assetId = asset.id;
    record.storedSizeBytes = Number(asset.storedSizeBytes); record.storageKey = asset.storageKey;
    checkpoint.state.photos[slotKey] = record; await checkpoint.save();
  }

  const photoRow = await profileService.addPhoto(item.user.id, record.assetId);
  if (photoRow.userId !== item.user.id || photoRow.position !== photo.position || photoRow.isMain !== photo.isMain || photoRow.assetId !== record.assetId) fail(`${slotKey} profile photo association ordering or ownership is incorrect.`);
  record.status = 'associated'; record.profilePhotoId = photoRow.id; record.position = photoRow.position; record.isMain = photoRow.isMain;
  checkpoint.state.photos[slotKey] = record; await checkpoint.save();
  return record;
}

async function importPhotos(runtime, manifest, checkpoint) {
  const { prisma, profileService } = runtime;
  const profilePhase = await verifyProfilePhase(prisma, manifest.profiles);
  if (profilePhase.users !== EXPECTED_USERS || profilePhase.profiles !== EXPECTED_USERS || !profilePhase.profileFieldsComplete || profilePhase.privateOrientation !== EXPECTED_USERS) {
    fail('Photo phase is blocked until all 60 synthetic User/Profile records and privacy settings exist.');
  }
  checkpoint.state.profilePhase = true; checkpoint.state.usersCreated = EXPECTED_USERS; checkpoint.state.profilesCreated = EXPECTED_USERS; await checkpoint.save();
  const totals = { reserved: 0, ready: 0, associated: 0, completedProfiles: 0 };
  for (const item of manifest.profiles) {
    const photos = [...item.photos].sort((a, b) => a.slot - b.slot);
    for (const photo of photos) {
      const slotKey = `${item.syntheticRefId}:photo-${String(photo.slot).padStart(2, '0')}`;
      const prior = checkpoint.state.photos[slotKey]?.status;
      const record = await checkpointPhotoAssociation(runtime, item, photo, checkpoint);
      if (!prior && record.reservationId) totals.reserved += 1;
      if (record.processingStatus === 'READY') totals.ready += 1;
      if (record.status === 'associated') totals.associated += 1;
    }
    const current = await prisma.profile.findUnique({ where: { userId: item.user.id }, select: { completedAt: true } });
    if (!current?.completedAt) await profileService.complete(item.user.id);
    checkpoint.state.profiles[item.syntheticRefId] = { ...(checkpoint.state.profiles[item.syntheticRefId] ?? {}), status: 'complete' };
    await checkpoint.save();
    totals.completedProfiles += 1;
  }
  checkpoint.state.lastError = null; await checkpoint.save();
  return { ...totals, ...await verifyFinal(prisma, manifest.profiles) };
}

async function verifyFinal(prisma, profiles) {
  const ids = profiles.map(item => item.user.id);
  const [users, profileRows, photos] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, isSynthetic: true, syntheticBatchId: BATCH }, select: { id: true, syntheticRefId: true, profile: { select: { userId: true } } } }),
    prisma.profile.findMany({ where: { userId: { in: ids } }, select: { userId: true, completedAt: true, owner: { select: { isSynthetic: true, syntheticBatchId: true, syntheticRefId: true, privacySettings: { select: { showSexualOrientation: true } } } }, photos: { orderBy: { position: 'asc' }, select: { id: true, assetId: true, position: true, isMain: true, asset: { select: { userId: true, type: true, processingStatus: true, storageKey: true, storedSizeBytes: true } } } } } }),
    prisma.profilePhoto.count({ where: { userId: { in: ids } } }),
  ]);
  const allProfilesCorrect = profileRows.length === EXPECTED_USERS && profileRows.every(profile => profile.completedAt && profile.owner.isSynthetic
    && profile.owner.syntheticBatchId === BATCH && profile.owner.syntheticRefId === profiles.find(item => item.user.id === profile.userId)?.syntheticRefId
    && profile.owner.privacySettings?.showSexualOrientation === false && profile.photos.length === 2
    && profile.photos[0].position === 0 && profile.photos[0].isMain === true
    && profile.photos[1].position === 1 && profile.photos[1].isMain === false
    && profile.photos.every(photo => photo.asset.userId === profile.userId && photo.asset.type === 'PROFILE_PHOTO' && photo.asset.processingStatus === 'READY'));
  const storageFiles = [];
  for (const profile of profileRows) for (const photo of profile.photos) {
    const pathToFile = path.join(MEDIA_ROOT, photo.asset.storageKey);
    const file = await stat(pathToFile); storageFiles.push(file.size);
    if (!file.isFile() || file.size < 1) fail('Processed media file is missing or empty.');
  }
  if (users.length !== EXPECTED_USERS || photos !== EXPECTED_PHOTOS || !allProfilesCorrect || storageFiles.length !== EXPECTED_PHOTOS) fail('Final import verification failed.');
  return { users: users.length, profiles: profileRows.length, photos, primaryPhotos: profileRows.filter(profile => profile.photos[0]?.isMain).length, secondaryPhotos: profileRows.filter(profile => profile.photos[1] && !profile.photos[1].isMain).length, allReady: allProfilesCorrect, ownershipCorrect: allProfilesCorrect, orientationPrivate: profileRows.filter(profile => profile.owner.privacySettings?.showSexualOrientation === false).length };
}

async function main() {
  if (!PHASE) fail('Select exactly one phase: --profiles or --photos.');
  const url = new URL(process.env.DATABASE_URL || '');
  if (url.hostname !== 'chocolate-postgres-chemicalromance2026.i.aivencloud.com' || url.pathname !== '/defaultdb') fail('Refusing to import outside the pinned production Aiven defaultdb.');
  const manifest = await readAndValidateManifest();
  const manifestHash = sha256(await readFile(MANIFEST_PATH));
  const checkpoint = await checkpointStore(manifestHash);

  const [{ PrismaService }, { MediaService }, { MediaStorageService }, { MediaProcessorService }, { BuiltInReplayAnalysisProvider }, { DiscoveryPrivacyService }, { ProfileService }, { DiscoveryService }, capability] = await Promise.all([
    import('/app/dist/prisma/prisma.service.js'), import('/app/dist/media/media.service.js'), import('/app/dist/media/media-storage.service.js'),
    import('/app/dist/media/media-processor.service.js'), import('/app/dist/media/verification-analysis.provider.js'),
    import('/app/dist/discovery/discovery-privacy.service.js'), import('/app/dist/profile/profile.service.js'),
    import('/app/dist/discovery/discovery.service.js'), import('/app/dist/media/synthetic-batch-import.capability.js'),
  ]);
  const prisma = new PrismaService();
  await prisma.onModuleInit();
  const privacy = new DiscoveryPrivacyService(prisma);
  const storage = new MediaStorageService();
  const processor = new MediaProcessorService();
  const media = new MediaService(prisma, storage, processor, new BuiltInReplayAnalysisProvider(prisma), privacy);
  const profileService = new ProfileService(prisma, media);
  const discoveryService = new DiscoveryService(prisma, privacy);
  const runtime = { prisma, privacy, storage, processor, media, profileService, discoveryService, capability: capability.SYNTHETIC_BATCH_IMPORT_CAPABILITY };
  try {
    await assertProductionDatabase(prisma);
    const collisionState = await accountCollisionState(prisma, manifest.profiles);
    if (PHASE === 'profiles') {
      const result = await importProfiles(runtime, manifest, checkpoint);
      console.log(JSON.stringify({ phase: PHASE, batch: BATCH, database: 'defaultdb', sourceImagesValidated: manifest.files.length, createdUsers: result.createdUsers, totalUsers: result.users, totalProfiles: result.profiles, profileFieldsComplete: result.profileFieldsComplete, orientationPrivate: result.privateOrientation, preexistingExactBatchRows: collisionState.existingRefs.size }));
      return;
    }
    if (!checkpoint.state.profilePhase && (await verifyProfilePhase(prisma, manifest.profiles)).profiles !== EXPECTED_USERS) fail('Photo upload is forbidden until the accounts-and-profiles phase is complete.');
    const result = await importPhotos(runtime, manifest, checkpoint);
    console.log(JSON.stringify({ phase: PHASE, batch: BATCH, database: 'defaultdb', ...result }));
  } catch (error) {
    checkpoint.state.lastError = { phase: PHASE, message: String(error?.message ?? error).slice(0, 500), at: new Date().toISOString() };
    await checkpoint.save();
    console.error(JSON.stringify({ phase: PHASE, batch: BATCH, error: checkpoint.state.lastError.message, completedUsers: checkpoint.state.usersCreated, completedProfiles: checkpoint.state.profilesCreated, associatedPhotos: Object.values(checkpoint.state.photos).filter(photo => photo.status === 'associated').length }));
    process.exitCode = 1;
  } finally {
    await prisma.onModuleDestroy();
  }
}

await main();
