#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BATCH_ID,
  DEFAULT_MANIFEST,
  ESTIMATED_NEURONS,
  MODEL,
  OUTPUT_SIZE,
  REFERENCE_SIZE,
  RunnerError,
  callModel,
  inspectImage,
  loadCloudflareEnv,
  promptForFirst,
  promptForReference,
  resizeImageForReference,
  sha256,
  validateManifest,
  writeImageExclusive,
} from './cloudflare-flux2-klein-test.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_DIR = path.join(ROOT, 'output', 'cloudflare-flux2-klein-test-final');
const BATCH_MANIFEST_PATH = path.join(OUTPUT_DIR, 'batch-manifest.json');
const PROFILE_BATCH_SIZE = 5;
const NEURONS_PER_OUTPUT = 26.05;
const NEURONS_PER_REFERENCE = 5.37;
const PHOTO_PATTERN = /^(choc50-v1-\d{3})__photo-0([12])\.(jpg|png)$/;

function ensure(condition, message) {
  if (!condition) throw new RunnerError(message);
}

async function exists(filePath) {
  return stat(filePath).then(() => true, (error) => error?.code === 'ENOENT' ? false : Promise.reject(error));
}

async function atomicWriteJson(filePath, value) {
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await rename(temporary, filePath);
}

async function readVerifiedImage(filePath, expectedSha256) {
  const bytes = await readFile(filePath);
  const image = inspectImage(bytes, { expectedWidth: OUTPUT_SIZE, expectedHeight: OUTPUT_SIZE });
  const extension = path.extname(filePath).toLowerCase();
  ensure((image.format === 'jpeg' && extension === '.jpg') || (image.format === 'png' && extension === '.png'), `image extension does not match detected format: ${path.basename(filePath)}.`);
  const digest = sha256(bytes);
  ensure(!expectedSha256 || digest === expectedSha256, `saved image hash does not match the checkpoint: ${path.basename(filePath)}.`);
  return { bytes, image, digest };
}

function newBatchManifest(manifest, sourceHash) {
  return {
    manifestVersion: 1,
    syntheticBatchId: BATCH_ID,
    model: MODEL,
    sourceManifestPath: path.relative(ROOT, DEFAULT_MANIFEST),
    sourceManifestSha256AtStart: sourceHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    plan: {
      profiles: 50,
      photographs: 100,
      alreadyGeneratedAtStart: 2,
      newPhotographsTarget: 98,
      estimatedNeuronUsageForNewPhotographs: 49 * ESTIMATED_NEURONS,
      profileBatchSize: PROFILE_BATCH_SIZE,
      outputDimensions: `${OUTPUT_SIZE}x${OUTPUT_SIZE}`,
      referenceDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}`,
    },
    progress: {
      status: 'reconciling',
      verifiedPhotographs: 0,
      generatedPhotographsAfterStart: 0,
      completeProfiles: 0,
      remainingPhotographs: 100,
      inferenceRequestsStarted: 0,
      updatedAt: new Date().toISOString(),
    },
    profiles: manifest.profiles.map((profile) => ({
      syntheticRefId: profile.syntheticRefId,
      userId: profile.userId ?? profile.user?.id ?? profile.profile?.userId,
      photographs: [],
    })),
  };
}

async function loadOrCreateBatchManifest(manifest, sourceHash) {
  if (!(await exists(BATCH_MANIFEST_PATH))) return newBatchManifest(manifest, sourceHash);
  let batch;
  try {
    batch = JSON.parse(await readFile(BATCH_MANIFEST_PATH, 'utf8'));
  } catch {
    throw new RunnerError('existing batch progress manifest is unreadable; stopped without making inference requests.');
  }
  ensure(batch.syntheticBatchId === BATCH_ID && batch.model === MODEL, 'existing batch progress manifest belongs to a different batch or model.');
  ensure(Array.isArray(batch.profiles) && batch.profiles.length === 50, 'existing batch progress manifest has an invalid profile list.');
  return batch;
}

function profileState(batch, refId) {
  const entry = batch.profiles.find((profile) => profile.syntheticRefId === refId);
  ensure(entry, `batch progress manifest is missing ${refId}.`);
  return entry;
}

function photoState(profile, slot) {
  return profile.photographs.find((photo) => photo.slot === slot);
}

function makePhotoRecord({ refId, slot, filename, relativePath, image, digest, sizeBytes, inference, reference, recovered = false }) {
  return {
    slot,
    filename,
    relativePath,
    format: image.format,
    mimeType: image.format === 'jpeg' ? 'image/jpeg' : 'image/png',
    width: image.width,
    height: image.height,
    sizeBytes,
    sha256: digest,
    status: 'verified',
    recoveredFromDisk: recovered,
    inference: inference ?? null,
    usedReferenceImage: slot === 2,
    reference: slot === 2 ? (reference ?? null) : null,
  };
}

async function recordExistingFile({ manifest, batch, refId, slot, filename, sourceMetadata = null, sourceReference = null }) {
  const filePath = path.join(OUTPUT_DIR, filename);
  const { image, digest, bytes } = await readVerifiedImage(filePath, sourceMetadata?.sha256);
  const state = profileState(batch, refId);
  const current = photoState(state, slot);
  if (current) {
    ensure(current.filename === filename && current.sha256 === digest, `checkpoint conflicts with saved image ${filename}.`);
    return;
  }
  const previousReference = sourceMetadata?.usedReferenceImage
    ? {
      field: 'input_image_0',
      sourceFilename: sourceReference?.sourcePath ?? batch.profiles[0]?.photographs?.[0]?.filename ?? 'choc50-v1-001__photo-01.jpg',
      sourceSha256: sourceReference?.sourceSha256 ?? batch.profiles[0]?.photographs?.[0]?.sha256 ?? null,
      sentDimensions: sourceReference?.sentDimensions ?? '448x448',
      sourceFormat: sourceReference?.sourceFormat ?? 'jpeg',
      sentFormat: sourceReference?.sentFormat ?? sourceReference?.sourceFormat ?? 'jpeg',
      resizedFromSavedImage: true,
    }
    : null;
  state.photographs.push(makePhotoRecord({
    refId,
    slot,
    filename,
    relativePath: path.relative(ROOT, filePath),
    image,
    digest,
    sizeBytes: bytes.length,
    inference: sourceMetadata ? {
      httpStatus: sourceMetadata.apiHttpStatus,
      responseContentType: sourceMetadata.responseContentType,
      responseEncoding: sourceMetadata.responseEncoding,
      payloadField: sourceMetadata.payloadField,
      actualNeuronUsage: sourceMetadata.actualNeuronUsage,
      seed: null,
    } : null,
    reference: previousReference,
    recovered: !sourceMetadata,
  }));
  state.photographs.sort((left, right) => left.slot - right.slot);
}

async function reconcileExistingOutput(manifest, batch, sourceData) {
  const directoryFiles = await readdir(OUTPUT_DIR);
  const candidates = new Map();
  for (const filename of directoryFiles) {
    const match = filename.match(PHOTO_PATTERN);
    if (!match) continue;
    const [, refId, slotText] = match;
    const slot = Number(slotText);
    const key = `${refId}:${slot}`;
    if (!candidates.has(key)) candidates.set(key, []);
    candidates.get(key).push(filename);
  }

  let testManifest = null;
  const testManifestPath = path.join(OUTPUT_DIR, 'test-manifest.json');
  if (await exists(testManifestPath)) {
    try {
      testManifest = JSON.parse(await readFile(testManifestPath, 'utf8'));
    } catch {
      throw new RunnerError('existing two-image test manifest is unreadable; stopped before inference.');
    }
  }

  for (const entry of manifest.profiles) {
    for (const slot of [1, 2]) {
      const state = profileState(batch, entry.syntheticRefId);
      if (photoState(state, slot)) {
        const saved = photoState(state, slot);
        await readVerifiedImage(path.resolve(ROOT, saved.relativePath), saved.sha256);
        continue;
      }
      const files = candidates.get(`${entry.syntheticRefId}:${slot}`) ?? [];
      ensure(files.length <= 1, `multiple existing image files found for ${entry.syntheticRefId} photo ${slot}; refusing to choose or overwrite.`);
      if (!files.length) {
        const planned = entry.photos.items.find((item) => item.slot === slot);
        ensure(planned?.status !== 'generated' && planned?.status !== 'ready', `manifest marks ${entry.syntheticRefId} photo ${slot} generated, but its file is missing.`);
        continue;
      }
      let sourceMetadata = null;
      if (entry.syntheticRefId === 'choc50-v1-001' && testManifest?.profile?.syntheticRefId === entry.syntheticRefId) {
        sourceMetadata = testManifest.photographs?.find((photo) => photo.slot === slot) ?? null;
        ensure(sourceMetadata, `existing test manifest has no metadata for first profile photo ${slot}.`);
      }
      await recordExistingFile({ manifest, batch, refId: entry.syntheticRefId, slot, filename: files[0], sourceMetadata, sourceReference: testManifest?.referenceImage ?? null });
    }
  }

  if (batch.inFlightRequest) {
    const recovered = photoState(profileState(batch, batch.inFlightRequest.syntheticRefId), batch.inFlightRequest.slot);
    if (recovered) {
      const uncertain = batch.uncertainRequests?.find((request) => request.syntheticRefId === recovered.syntheticRefId && request.slot === recovered.slot);
      if (uncertain) {
        uncertain.status = 'resolved-from-verified-file';
        uncertain.resolvedFilename = recovered.filename;
        uncertain.resolvedAt = new Date().toISOString();
      }
      batch.inFlightRequest = null;
      if (batch.uncertainRequest?.syntheticRefId === recovered.syntheticRefId && batch.uncertainRequest?.slot === recovered.slot) {
        batch.uncertainRequest.status = 'resolved-from-verified-file';
        batch.uncertainRequest.resolvedFilename = recovered.filename;
      }
    }
  }
}

function refreshProgress(batch) {
  const total = batch.profiles.reduce((count, entry) => count + entry.photographs.length, 0);
  const completeProfiles = batch.profiles.filter((entry) => entry.photographs.length === 2).length;
  const verifiedReferences = batch.profiles.reduce((count, entry) => count + (entry.photographs.some((photo) => photo.slot === 2 && photo.usedReferenceImage) ? 1 : 0), 0);
  const pendingReferenceInputs = batch.profiles.reduce((count, entry) => count + (entry.photographs.some((photo) => photo.slot === 2) ? 0 : 1), 0);
  batch.progress.verifiedPhotographs = total;
  batch.progress.generatedPhotographsAfterStart = Math.max(0, total - 2);
  batch.progress.completeProfiles = completeProfiles;
  batch.progress.remainingPhotographs = 100 - total;
  batch.progress.estimatedNeuronUsageForVerifiedImages = Number((total * NEURONS_PER_OUTPUT + verifiedReferences * NEURONS_PER_REFERENCE).toFixed(2));
  batch.progress.estimatedNeuronUsageForRemainingImages = Number((batch.progress.remainingPhotographs * NEURONS_PER_OUTPUT + pendingReferenceInputs * NEURONS_PER_REFERENCE).toFixed(2));
  const uncertainHistory = [batch.uncertainRequest, ...(batch.uncertainRequests ?? [])].filter(Boolean);
  batch.progress.potentialNeuronUsageForUncertainRequests = Number(uncertainHistory
    .filter((request) => request.possiblySubmitted && request.status !== 'resolved-from-verified-file')
    .reduce((sum, request) => sum + (request.potentialNeuronUsage ?? request.potentialAdditionalNeuronUsage ?? 0), 0).toFixed(2));
  batch.progress.updatedAt = new Date().toISOString();
  batch.updatedAt = batch.progress.updatedAt;
}

async function saveBatch(batch) {
  refreshProgress(batch);
  await atomicWriteJson(BATCH_MANIFEST_PATH, batch);
}

function applyPhotoRecordsToSource(source) {
  for (const entry of source.profiles) {
    const state = profileState(source._batch, entry.syntheticRefId);
    for (const photo of state.photographs) {
      const item = entry.photos.items.find((candidate) => candidate.slot === photo.slot);
      ensure(item, `source manifest lacks ${entry.syntheticRefId} photo slot ${photo.slot}.`);
      item.filename = photo.filename;
      item.relativePath = photo.relativePath;
      item.format = photo.format;
      item.mimeType = photo.mimeType;
      item.sizeBytes = photo.sizeBytes;
      item.sha256 = photo.sha256;
      item.status = 'generated';
    }
    entry.photos.items.sort((left, right) => left.slot - right.slot);
    entry.photos.status = state.photographs.length === 2 ? 'generated' : state.photographs.length ? 'partially-generated' : 'pending-generation';
  }
  delete source._batch;
  return source;
}

async function saveSourceManifest(sourceData, batch) {
  const source = structuredClone(sourceData);
  source._batch = batch;
  const updated = applyPhotoRecordsToSource(source);
  await atomicWriteJson(DEFAULT_MANIFEST, updated);
  return updated;
}

function seedFor(refId, slot) {
  const digest = createHash('sha256').update(`${BATCH_ID}:${refId}:${slot}`).digest();
  return digest.readUInt32BE(0) & 0x7fffffff;
}

function makeRemainingEstimate(manifest, batch) {
  let neurons = 0;
  let remainingPhotos = 0;
  for (const entry of manifest.profiles) {
    const state = profileState(batch, entry.syntheticRefId);
    const done = new Set(state.photographs.map((photo) => photo.slot));
    for (const slot of [1, 2]) {
      if (done.has(slot)) continue;
      remainingPhotos += 1;
      neurons += NEURONS_PER_OUTPUT;
      if (slot === 2) neurons += NEURONS_PER_REFERENCE;
    }
  }
  return { remainingPhotos, neurons: Number(neurons.toFixed(2)) };
}

function requireFreePlan(estimate) {
  ensure(process.env.CLOUDFLARE_WORKERS_AI_PLAN === 'free', 'Workers AI plan must be confirmed as Free; no inference request was made.');
  const knownText = process.env.CLOUDFLARE_FREE_NEURONS_REMAINING;
  if (knownText) {
    const known = Number(knownText);
    ensure(Number.isFinite(known) && known >= estimate.neurons, `known Free Neuron balance is below the estimated ${estimate.neurons} Neurons remaining; no inference request was made.`);
  } else {
    ensure(process.env.CLOUDFLARE_FREE_PLAN_CONFIRMED === 'yes', 'Workers Free confirmation is required when exact remaining Neurons cannot be queried; no inference request was made.');
  }
}

async function saveProgressAfterPhoto(sourceData, batch) {
  await saveBatch(batch);
  await saveSourceManifest(sourceData, batch);
}

async function generatePhoto({ entry, slot, batch, sourceData, credentials, variant }) {
  const state = profileState(batch, entry.syntheticRefId);
  const existing = photoState(state, slot);
  if (existing) {
    await readVerifiedImage(path.resolve(ROOT, existing.relativePath), existing.sha256);
    return;
  }

  let reference = null;
  let referenceRecord = null;
  if (slot === 2) {
    referenceRecord = photoState(state, 1);
    ensure(referenceRecord, `${entry.syntheticRefId} photo 01 is not verified; cannot build photo 02 reference.`);
    reference = resizeImageForReference(await readFile(path.resolve(ROOT, referenceRecord.relativePath)), REFERENCE_SIZE);
  }

  const seed = seedFor(entry.syntheticRefId, slot);
  const response = await callModel({
    accountId: credentials.accountId,
    token: credentials.token,
    prompt: slot === 1 ? promptForFirst(entry, variant) : promptForReference(entry, variant),
    reference,
    seed,
    onRequest: async () => {
      batch.progress.inferenceRequestsStarted += 1;
      batch.progress.status = 'running';
      batch.inFlightRequest = {
        syntheticRefId: entry.syntheticRefId,
        slot,
        requestOrdinal: batch.progress.inferenceRequestsStarted,
        startedAt: new Date().toISOString(),
      };
      const uncertain = batch.uncertainRequests?.find((request) => request.syntheticRefId === entry.syntheticRefId && request.slot === slot);
      if (uncertain?.status === 'approved-replacement-pending') {
        uncertain.replacementRequestStartedAt = batch.inFlightRequest.startedAt;
        uncertain.replacementRequestOrdinal = batch.progress.inferenceRequestsStarted;
        uncertain.status = 'replacement-request-started';
      }
      await saveBatch(batch);
    },
  });
  const written = await writeImageExclusive(OUTPUT_DIR, entry.syntheticRefId, slot, response.image);
  const filename = path.basename(written.path);
  const record = makePhotoRecord({
    refId: entry.syntheticRefId,
    slot,
    filename,
    relativePath: path.relative(ROOT, written.path),
    image: { format: response.format, width: response.width, height: response.height },
    digest: written.sha256,
    sizeBytes: written.sizeBytes,
    inference: {
      httpStatus: response.httpStatus,
      responseContentType: response.responseContentType,
      responseEncoding: response.responseEncoding,
      payloadField: response.payloadField,
      actualNeuronUsage: response.actualNeuronUsage,
      seed,
    },
    reference: slot === 2 ? {
      field: 'input_image_0',
      sourceFilename: referenceRecord.filename,
      sourceSha256: referenceRecord.sha256,
      sourceFormat: referenceRecord.format,
      sentDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}`,
      sentFormat: detectFormat(reference),
      resizedFromSavedImage: true,
    } : null,
  });
  state.photographs.push(record);
  state.photographs.sort((left, right) => left.slot - right.slot);
  batch.inFlightRequest = null;
  const uncertain = batch.uncertainRequests?.find((request) => request.syntheticRefId === entry.syntheticRefId && request.slot === slot);
  if (uncertain?.replacementRequestStartedAt) {
    uncertain.status = 'resolved-by-approved-replacement';
    uncertain.resolvedFilename = filename;
    uncertain.resolvedAt = new Date().toISOString();
  }
  await saveProgressAfterPhoto(sourceData, batch);
  console.log(JSON.stringify({
    event: 'photo-verified',
    syntheticRefId: entry.syntheticRefId,
    slot,
    filename,
    format: response.format,
    dimensions: `${response.width}x${response.height}`,
    sizeBytes: written.sizeBytes,
    inferenceRequestsStarted: batch.progress.inferenceRequestsStarted,
    verifiedPhotos: batch.progress.verifiedPhotographs,
    remainingPhotos: batch.progress.remainingPhotographs,
    estimatedNeuronUsageForVerifiedImages: batch.progress.estimatedNeuronUsageForVerifiedImages,
    estimatedNeuronUsageForRemainingImages: batch.progress.estimatedNeuronUsageForRemainingImages,
  }));
}

function detectFormat(bytes) {
  return inspectImage(bytes).format;
}

function validateAllGenerated(manifest, batch) {
  const hashes = new Set();
  const outputNames = new Set();
  for (const entry of manifest.profiles) {
    const state = profileState(batch, entry.syntheticRefId);
    ensure(state.photographs.length === 2, `${entry.syntheticRefId} does not have two verified photographs.`);
    for (const photo of state.photographs) {
      ensure(photo.width === OUTPUT_SIZE && photo.height === OUTPUT_SIZE, `${photo.filename} has invalid dimensions.`);
      ensure(!hashes.has(photo.sha256), `duplicate image content found at ${photo.filename}.`);
      ensure(!outputNames.has(photo.filename), `duplicate output filename found: ${photo.filename}.`);
      hashes.add(photo.sha256);
      outputNames.add(photo.filename);
      const profile = manifest.profiles.find((candidate) => candidate.syntheticRefId === entry.syntheticRefId);
      const mapped = profile.photos.items.find((item) => item.slot === photo.slot);
      ensure(mapped?.filename === photo.filename && mapped?.format === photo.format && mapped?.status === 'generated', `profile manifest does not map ${photo.filename} to ${entry.syntheticRefId}.`);
    }
    const second = state.photographs.find((photo) => photo.slot === 2);
    ensure(second?.usedReferenceImage && second.reference?.field === 'input_image_0', `${entry.syntheticRefId} photo 02 has no recorded photo 01 reference.`);
    ensure(second.reference.sourceFilename === state.photographs.find((photo) => photo.slot === 1)?.filename, `${entry.syntheticRefId} photo 02 reference does not point to photo 01.`);
  }
  return { profiles: manifest.profiles.length, photographs: outputNames.size, uniqueHashes: hashes.size };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0];
  const maxProfilesOption = args.find((arg) => arg.startsWith('--max-profiles='));
  const maxProfiles = maxProfilesOption ? Number(maxProfilesOption.slice('--max-profiles='.length)) : Number.POSITIVE_INFINITY;
  const replacementOption = args.find((arg) => arg.startsWith('--replace-approved-uncertain='));
  const replacementTarget = replacementOption?.slice('--replace-approved-uncertain='.length) ?? null;
  ensure(['--preflight', '--generate-remaining'].includes(mode), 'usage: node scripts/cloudflare-flux2-klein-batch.mjs --preflight|--generate-remaining [--max-profiles=N] [--replace-approved-uncertain=REF:SLOT]');
  ensure(maxProfiles === Number.POSITIVE_INFINITY || (Number.isInteger(maxProfiles) && maxProfiles > 0), '--max-profiles must be a positive integer.');
  ensure(!replacementTarget || /^choc50-v1-\d{3}:[12]$/.test(replacementTarget), '--replace-approved-uncertain must name one profile reference and slot.');
  ensure(await exists(OUTPUT_DIR), 'existing output directory is missing; refusing to replace the first two photographs.');
  const credentials = mode === '--generate-remaining' ? await loadCloudflareEnv() : null;
  const sourceBytes = await readFile(DEFAULT_MANIFEST);
  let sourceData;
  try {
    sourceData = JSON.parse(sourceBytes.toString('utf8'));
  } catch {
    throw new RunnerError('source profile manifest is not valid JSON.');
  }
  const validated = validateManifest(sourceData);
  ensure(validated.profiles.length === 50, 'source profile manifest must contain exactly 50 profiles.');
  const batch = await loadOrCreateBatchManifest(sourceData, sha256(sourceBytes));
  await reconcileExistingOutput(sourceData, batch, sourceData);

  let approvedReplacement = null;
  if (batch.inFlightRequest) {
    const target = `${batch.inFlightRequest.syntheticRefId}:${batch.inFlightRequest.slot}`;
    const uncertain = batch.uncertainRequests?.find((request) => `${request.syntheticRefId}:${request.slot}` === target);
    ensure(replacementTarget === target && uncertain, `request ${batch.inFlightRequest.requestOrdinal} for ${target} has no verified output; explicit approval is required before replacement.`);
    ensure(!uncertain.replacementRequestStartedAt, `the replacement for ${target} was already started; refusing a second replacement.`);
    uncertain.replacementApprovedAt = new Date().toISOString();
    uncertain.status = 'approved-replacement-pending';
    approvedReplacement = target;
    batch.inFlightRequest = null;
  }
  for (const uncertain of batch.uncertainRequests ?? []) {
    if (uncertain.status === 'resolved-by-approved-replacement' || uncertain.status === 'resolved-from-verified-file') continue;
    const target = `${uncertain.syntheticRefId}:${uncertain.slot}`;
    if (target === approvedReplacement) continue;
    ensure(false, `uncertain request ${target} needs explicit approval; refusing to retry it.`);
  }

  const estimate = makeRemainingEstimate(sourceData, batch);
  ensure(estimate.remainingPhotos === 98 || estimate.remainingPhotos < 98, `unexpected remaining photograph count (${estimate.remainingPhotos}).`);
  requireFreePlan(estimate);
  if (mode === '--preflight') {
    console.log(JSON.stringify({
      readyForRemainingBatch: estimate.remainingPhotos > 0,
      batchId: BATCH_ID,
      model: MODEL,
      profiles: validated.profiles.length,
      alreadyVerifiedPhotographs: 100 - estimate.remainingPhotos,
      remainingPhotographs: estimate.remainingPhotos,
      expectedInferenceRequests: estimate.remainingPhotos,
      estimatedNeurons: estimate.neurons,
      profileBatchSize: Number.isFinite(maxProfiles) ? maxProfiles : PROFILE_BATCH_SIZE,
      replaceApprovedUncertainRequest: approvedReplacement,
      outputDirectory: OUTPUT_DIR,
      progressManifest: BATCH_MANIFEST_PATH,
      sourceManifestWillBeUpdatedWithActualFilenamesAndFormats: true,
      credentialsRead: false,
      inferenceRequestsSent: 0,
    }, null, 2));
    return;
  }
  await saveBatch(batch);
  sourceData = await saveSourceManifest(sourceData, batch);
  batch.plan.estimatedNeuronUsageForRemaining = estimate.neurons;
  batch.plan.remainingPhotographsAtResume = estimate.remainingPhotos;
  batch.progress.status = estimate.remainingPhotos ? 'running' : 'complete';
  batch.lastError = null;
  await saveBatch(batch);

  console.log(JSON.stringify({
    event: 'batch-start',
    model: MODEL,
    syntheticBatchId: BATCH_ID,
    previouslyVerifiedPhotographs: 100 - estimate.remainingPhotos,
    remainingPhotographs: estimate.remainingPhotos,
    estimatedNeuronUsage: estimate.neurons,
    profileBatchSize: Number.isFinite(maxProfiles) ? maxProfiles : PROFILE_BATCH_SIZE,
    outputDirectory: OUTPUT_DIR,
    progressManifest: BATCH_MANIFEST_PATH,
  }));

  try {
    let profilesInBatch = 0;
    const incompleteProfiles = sourceData.profiles.slice(1).filter((entry) => profileState(batch, entry.syntheticRefId).photographs.length < 2);
    const selectedProfiles = incompleteProfiles.slice(0, maxProfiles);
    for (const [selectedIndex, entry] of selectedProfiles.entries()) {
      const state = profileState(batch, entry.syntheticRefId);
      for (const slot of [1, 2]) {
        try {
          await generatePhoto({ entry, slot, batch, sourceData, credentials, variant: sourceData.profiles.indexOf(entry) - 1 });
        } catch (error) {
          if (batch.inFlightRequest) {
            batch.inFlightRequest.responseError = `${error?.name || 'Error'}: ${error?.message || 'request failed'}`;
            batch.inFlightRequest.failedAt = new Date().toISOString();
          }
          throw error;
        }
      }
      profilesInBatch += 1;
      if (profilesInBatch === PROFILE_BATCH_SIZE || selectedIndex === selectedProfiles.length - 1) {
        profilesInBatch = 0;
        console.log(JSON.stringify({
          event: 'profile-batch-checkpoint',
          completedProfiles: batch.progress.completeProfiles,
          verifiedPhotographs: batch.progress.verifiedPhotographs,
          remainingPhotographs: batch.progress.remainingPhotographs,
          inferenceRequestsStarted: batch.progress.inferenceRequestsStarted,
          estimatedNeuronUsageForVerifiedImages: batch.progress.estimatedNeuronUsageForVerifiedImages,
          estimatedNeuronUsageForRemainingImages: batch.progress.estimatedNeuronUsageForRemainingImages,
        }));
      }
    }

    refreshProgress(batch);
    if (batch.progress.remainingPhotographs > 0) {
      batch.progress.status = 'checkpointed';
      batch.lastError = null;
      await saveBatch(batch);
      console.log(JSON.stringify({
        event: 'execution-checkpoint',
        verifiedPhotographs: batch.progress.verifiedPhotographs,
        remainingPhotographs: batch.progress.remainingPhotographs,
        inferenceRequestsStarted: batch.progress.inferenceRequestsStarted,
        estimatedNeuronUsageForVerifiedImages: batch.progress.estimatedNeuronUsageForVerifiedImages,
        estimatedNeuronUsageForRemainingImages: batch.progress.estimatedNeuronUsageForRemainingImages,
        potentialNeuronUsageForUncertainRequests: batch.progress.potentialNeuronUsageForUncertainRequests,
        progressManifest: BATCH_MANIFEST_PATH,
        nextCommand: 'env CLOUDFLARE_WORKERS_AI_PLAN=free CLOUDFLARE_FREE_PLAN_CONFIRMED=yes node scripts/cloudflare-flux2-klein-batch.mjs --generate-remaining --max-profiles=1',
      }));
      return;
    }

    const finalBytes = await readFile(DEFAULT_MANIFEST);
    const finalManifest = JSON.parse(finalBytes.toString('utf8'));
    const finalSummary = validateAllGenerated(finalManifest, batch);
    batch.progress.status = 'complete';
    batch.completedAt = new Date().toISOString();
    batch.progress.actualNeuronUsage = batch.profiles.flatMap((profile) => profile.photographs)
      .reduce((sum, photo) => sum + (Number.isFinite(photo.inference?.actualNeuronUsage) ? photo.inference.actualNeuronUsage : 0), 0) || null;
    await saveBatch(batch);
    console.log(JSON.stringify({
      event: 'batch-complete',
      ...finalSummary,
      generatedPhotographsAfterInitialPair: batch.progress.generatedPhotographsAfterStart,
      inferenceRequestsStartedForRemainingBatch: batch.progress.inferenceRequestsStarted,
      estimatedNeuronUsageFor98: batch.plan.estimatedNeuronUsageForNewPhotographs,
      potentialDuplicateRequestUsage: batch.progress.potentialNeuronUsageForUncertainRequests,
      actualNeuronUsageReportedByApi: batch.progress.actualNeuronUsage,
      estimatedNeuronUsageForVerifiedImages: batch.progress.estimatedNeuronUsageForVerifiedImages,
      progressManifest: BATCH_MANIFEST_PATH,
      sourceProfileManifest: DEFAULT_MANIFEST,
    }));
  } catch (error) {
    batch.progress.status = 'interrupted';
    batch.lastError = `${error?.name || 'Error'}: ${error?.message || 'generation stopped'}`;
    batch.interruptedAt = new Date().toISOString();
    await saveBatch(batch);
    console.error(JSON.stringify({
      event: 'batch-stopped',
      status: batch.progress.status,
      verifiedPhotographs: batch.progress.verifiedPhotographs,
      remainingPhotographs: batch.progress.remainingPhotographs,
      inferenceRequestsStarted: batch.progress.inferenceRequestsStarted,
      error: batch.lastError,
      automaticRetry: false,
      resumeCommand: 'env CLOUDFLARE_WORKERS_AI_PLAN=free CLOUDFLARE_FREE_PLAN_CONFIRMED=yes node scripts/cloudflare-flux2-klein-batch.mjs --generate-remaining --max-profiles=4',
    }));
    throw error;
  }
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  main().catch((error) => {
    console.error(`Stopped: ${error?.name || 'unexpected error'}: ${error?.message || 'unspecified failure'}; no automatic retry was attempted.`);
    process.exitCode = 1;
  });
}
