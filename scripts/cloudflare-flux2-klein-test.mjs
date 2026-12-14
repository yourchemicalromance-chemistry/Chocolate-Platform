#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');

export const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
export const BATCH_ID = 'choc50-v1';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_MANIFEST = path.join(ROOT, 'profiles-choc50-v1.json');
export const DEFAULT_OUT = path.join(ROOT, 'output', 'cloudflare-flux2-klein-test-final');
export const CREDENTIAL_FILE = '/opt/chocolate/.cloudflare-ai.env';
export const OUTPUT_SIZE = 512;
export const REFERENCE_SIZE = 448;
export const NEURONS_PER_INPUT_TILE = 5.37;
export const NEURONS_PER_OUTPUT_TILE = 26.05;
export const ESTIMATED_NEURONS = Number((2 * NEURONS_PER_OUTPUT_TILE + NEURONS_PER_INPUT_TILE).toFixed(2));
export const REQUIRED_REMAINING_NEURONS = 65;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  return crc >>> 0;
});

export class RunnerError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RunnerError';
  }
}

function requireCondition(condition, message) {
  if (!condition) throw new RunnerError(message);
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function detectImageFormat(bytes) {
  if (!Buffer.isBuffer(bytes)) bytes = Buffer.from(bytes);
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'gif';
  return 'unknown';
}

export function extensionForFormat(format) {
  if (format === 'jpeg') return '.jpg';
  if (format === 'png') return '.png';
  throw new RunnerError(`unsupported generated image format (${format}); only JPEG and PNG can be saved.`);
}

export function mimeForFormat(format) {
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'png') return 'image/png';
  throw new RunnerError(`unsupported image format (${format}).`);
}

function crc32(bytes, start, end) {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) crc = PNG_CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function validatePngContainer(bytes) {
  requireCondition(bytes.length >= 45 && bytes.subarray(0, 8).equals(PNG_SIGNATURE), 'PNG signature or minimum structure is invalid.');
  let offset = 8;
  let chunkCount = 0;
  let sawIdat = false;
  let sawIend = false;
  let width;
  let height;
  while (offset < bytes.length) {
    requireCondition(offset + 12 <= bytes.length, 'PNG has a truncated chunk header.');
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const end = offset + 12 + length;
    requireCondition(Number.isSafeInteger(end) && end <= bytes.length, 'PNG has a truncated chunk payload.');
    requireCondition(/^[A-Za-z]{4}$/.test(type), 'PNG contains an invalid chunk type.');
    requireCondition(crc32(bytes, offset + 4, offset + 8 + length) === bytes.readUInt32BE(offset + 8 + length), `PNG ${type} chunk CRC is invalid.`);
    if (chunkCount === 0) {
      requireCondition(type === 'IHDR' && length === 13, 'PNG must begin with a valid IHDR chunk.');
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
      requireCondition(width > 0 && height > 0, 'PNG dimensions must be positive.');
    } else {
      requireCondition(type !== 'IHDR', 'PNG contains a duplicate IHDR chunk.');
    }
    if (type === 'IDAT') sawIdat = true;
    offset = end;
    chunkCount += 1;
    if (type === 'IEND') {
      requireCondition(length === 0, 'PNG IEND chunk must be empty.');
      requireCondition(offset === bytes.length, 'PNG contains bytes after IEND.');
      sawIend = true;
      break;
    }
  }
  requireCondition(sawIdat, 'PNG contains no image data.');
  requireCondition(sawIend, 'PNG is missing its terminal IEND chunk.');
  return { width, height, chunkCount };
}

export function inspectImage(input, { expectedWidth, expectedHeight } = {}) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const format = detectImageFormat(bytes);
  requireCondition(format === 'png' || format === 'jpeg', `image signature is unsupported or invalid (${format}).`);

  let decoded;
  try {
    if (format === 'png') {
      validatePngContainer(bytes);
      decoded = PNG.sync.read(bytes, { checkCRC: true });
    } else {
      requireCondition(bytes.length >= 4 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9, 'JPEG is truncated or missing its terminal EOI marker.');
      decoded = jpeg.decode(bytes, {
        useTArray: true,
        tolerantDecoding: false,
        maxResolutionInMP: 2,
        maxMemoryUsageInMB: 64,
      });
    }
  } catch (error) {
    if (error instanceof RunnerError) throw error;
    throw new RunnerError(`${format.toUpperCase()} image cannot be decoded or is corrupt.`);
  }

  requireCondition(Number.isInteger(decoded.width) && Number.isInteger(decoded.height) && decoded.width > 0 && decoded.height > 0, `${format.toUpperCase()} image has invalid dimensions.`);
  requireCondition(decoded.data && decoded.data.length === decoded.width * decoded.height * 4, `${format.toUpperCase()} image pixel data is incomplete.`);
  if (expectedWidth !== undefined) requireCondition(decoded.width === expectedWidth, `image width is ${decoded.width}; expected ${expectedWidth}.`);
  if (expectedHeight !== undefined) requireCondition(decoded.height === expectedHeight, `image height is ${decoded.height}; expected ${expectedHeight}.`);
  return { format, width: decoded.width, height: decoded.height, decoded };
}

export function decodeImageString(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim();
  let declaredMime = null;
  let encoding = 'base64';
  const dataUri = text.match(/^data:(image\/(?:png|jpeg|jpg));base64,([\s\S]*)$/i);
  if (dataUri) {
    declaredMime = dataUri[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUri[1].toLowerCase();
    text = dataUri[2];
    encoding = 'data-uri-base64';
  }
  const compact = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) return null;
  const image = Buffer.from(compact, 'base64');
  const inputCanonical = compact.replace(/=+$/, '');
  const outputCanonical = image.toString('base64').replace(/=+$/, '');
  if (!image.length || inputCanonical !== outputCanonical) return null;
  return { image, encoding, declaredMime };
}

export function validateManifest(manifest) {
  const profiles = manifest?.profiles;
  requireCondition(Array.isArray(profiles), 'manifest has no profiles array.');
  const genderCounts = { Woman: 0, Man: 0 };
  const cityCounts = { Delhi: 0, Ghaziabad: 0 };
  const refs = new Set();
  const userIds = new Set();
  let slots = 0;

  for (const [index, entry] of profiles.entries()) {
    requireCondition(entry?.syntheticBatchId === BATCH_ID, `profile ${index + 1} has the wrong batch ID.`);
    const ref = entry.syntheticRefId;
    requireCondition(typeof ref === 'string' && ref.length > 0 && !refs.has(ref), `profile ${index + 1} has a missing or duplicate reference ID.`);
    refs.add(ref);
    const userId = entry.userId ?? entry.user?.id ?? entry.profile?.userId;
    requireCondition(typeof userId === 'string' && userId.length > 0 && !userIds.has(userId), `profile ${index + 1} has a missing or duplicate user ID.`);
    userIds.add(userId);
    const gender = entry.profile?.genderIdentity;
    requireCondition(Object.hasOwn(genderCounts, gender), `profile ${index + 1} has an unexpected gender value.`);
    genderCounts[gender] += 1;
    requireCondition(Number.isInteger(entry.profile?.age) && entry.profile.age >= 18 && entry.profile.age <= 45, `profile ${index + 1} age is outside 18-45.`);
    const city = entry.location?.city;
    requireCondition(Object.hasOwn(cityCounts, city), `profile ${index + 1} has an unexpected city.`);
    cityCounts[city] += 1;
    requireCondition(Array.isArray(entry.photos?.items) && entry.photos.items.length === 2, `profile ${index + 1} does not have exactly two planned photo slots.`);
    const positions = entry.photos.items.map((photo) => photo.position).sort();
    requireCondition(positions[0] === 0 && positions[1] === 1, `profile ${index + 1} photo positions are invalid.`);
    slots += entry.photos.items.length;
  }

  requireCondition(manifest.syntheticBatchId === BATCH_ID, 'top-level batch ID is not choc50-v1.');
  requireCondition(profiles.length === 50, `expected 50 profiles, found ${profiles.length}.`);
  requireCondition(genderCounts.Woman === 28 && genderCounts.Man === 22, 'gender distribution is not 28 women and 22 men.');
  requireCondition(cityCounts.Delhi === 25 && cityCounts.Ghaziabad === 25, 'location distribution is not 25 Delhi and 25 Ghaziabad.');
  requireCondition(slots === 100, `expected 100 photo slots, found ${slots}.`);
  return { profiles, genderCounts, cityCounts, slots };
}

const FIRST_SCENES = [
  'standing near leafy Lodhi Garden paths in soft morning shade, simple cotton kurta, open relaxed posture',
  'seated beside a bright cafe window, contemporary casual top, candid three-quarter pose',
  'on a quiet old Delhi lane with warm textured walls, understated everyday outfit, gentle late-afternoon light',
  'near a clean metro plaza with greenery, smart casual clothing, natural overcast daylight',
  'in a calm neighbourhood bookshop courtyard, modest printed kurta, soft side lighting',
  'by a sunlit residential balcony garden, relaxed contemporary shirt, easy natural smile',
  'walking through a shaded Ghaziabad park, casual layered outfit, candid movement',
  'at an outdoor chai cafe with soft bokeh, simple modern Indian clothing, warm evening light',
  'beside a quiet heritage-style archway, tasteful everyday outfit, bright diffused daylight',
];
const SECOND_SCENES = [
  'a relaxed seated pose at a neighbourhood cafe courtyard, wearing a distinct indigo outfit, golden-hour light',
  'a candid walking pose along a leafy park path, different light neutral clothing, soft cloudy daylight',
  'standing by a bookshop cafe wall, wearing a distinct small-print kurta, warm window light',
  'a casual waist-up portrait near a landscaped apartment courtyard, a different pastel shirt, early evening light',
  'a gentle side-facing pose at a quiet heritage lane, another contemporary outfit, soft morning light',
  'a relaxed outdoor tea-stall courtyard portrait, contrasting solid-color clothing, bright natural shade',
  'a candid laughing moment beside a garden path, a different layered outfit, late-afternoon sun',
  'a calm seated portrait in an airy studio cafe, distinct patterned everyday clothing, soft diffused light',
  'a natural mid-step pose beside a city garden wall, a different muted outfit, warm dusk light',
];

export function promptForFirst(profile, variant = 0) {
  const gender = profile.profile.genderIdentity.toLowerCase();
  const neighborhood = profile.location.neighborhood ? ` around ${profile.location.neighborhood},` : '';
  return `Photorealistic warm dating-app portrait of a clearly adult ${profile.profile.age}-year-old fictional Indian ${gender} from${neighborhood} ${profile.location.city}, India. Head-and-shoulders composition, looking naturally toward the camera with a relaxed friendly expression. Scene and styling: ${FIRST_SCENES[variant % FIRST_SCENES.length]}. Natural candid phone photography and realistic skin texture. Give this fictional adult a distinctive appearance, not resembling any real or public person or any known identity. Fully clothed and non-sexual. One person only; no text, logos, watermark, collage, or extra faces.`;
}

export function promptForReference(profile, variant = 0) {
  return `Create a second photorealistic dating-app photograph of the same clearly adult fictional Indian ${profile.profile.genderIdentity.toLowerCase()} shown in reference image 0. Preserve that person's facial identity, face shape, skin tone, hairstyle and adult appearance. Change pose, expression, clothing, background, setting and lighting: ${SECOND_SCENES[variant % SECOND_SCENES.length]}. The scene must feel plausible in ${profile.location.neighborhood ? `${profile.location.neighborhood}, ` : ''}${profile.location.city}, India. Fully clothed, non-sexual, natural realistic photography. One person only; no text, logos, watermark, collage, or extra faces.`;
}

export function resizeImageForReference(input, size = REFERENCE_SIZE) {
  requireCondition(Number.isInteger(size) && size > 0 && size < 512, 'reference image dimensions must be smaller than 512x512.');
  const inspected = inspectImage(input);
  const { width, height, data } = inspected.decoded;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / size));
    for (let x = 0; x < size; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / size));
      const src = (sourceY * width + sourceX) * 4;
      const dst = (y * size + x) * 4;
      rgba.set(data.subarray(src, src + 4), dst);
    }
  }
  const result = inspected.format === 'jpeg'
    ? jpeg.encode({ data: rgba, width: size, height: size }, 92).data
    : PNG.sync.write({ data: rgba, width: size, height: size });
  inspectImage(result, { expectedWidth: size, expectedHeight: size });
  return result;
}

export function buildRequestForm({ prompt, reference, seed }) {
  const form = new FormData();
  form.set('prompt', prompt);
  form.set('width', String(OUTPUT_SIZE));
  form.set('height', String(OUTPUT_SIZE));
  if (Number.isInteger(seed) && seed >= 0) form.set('seed', String(seed));
  if (reference) {
    const inspected = inspectImage(reference);
    requireCondition(inspected.width < 512 && inspected.height < 512, 'reference image must be smaller than 512x512 per the model API.');
    const filename = `reference.${inspected.format === 'jpeg' ? 'jpg' : inspected.format}`;
    form.set('input_image_0', new Blob([reference], { type: mimeForFormat(inspected.format) }), filename);
  }
  return form;
}

export async function writeImageExclusive(outDir, refId, slot, image) {
  const inspected = inspectImage(image, { expectedWidth: OUTPUT_SIZE, expectedHeight: OUTPUT_SIZE });
  const filename = `${refId}__photo-${String(slot).padStart(2, '0')}${extensionForFormat(inspected.format)}`;
  const outputPath = path.join(outDir, filename);
  await writeFile(outputPath, image, { flag: 'wx', mode: 0o600 });
  return { filename, path: outputPath, ...inspected, sizeBytes: image.length, sha256: sha256(image) };
}

export async function requireNewOutputDirectory(outDir) {
  const exists = await stat(outDir).then(() => true, (error) => error?.code === 'ENOENT' ? false : Promise.reject(error));
  requireCondition(!exists, `output directory already exists (${outDir}); refusing to overwrite or regenerate anything.`);
}

export function buildTestManifest({ sourceManifestPath, sourceManifestSha256, profile, first, second, generatedAt = new Date().toISOString() }) {
  const outputRecord = (slot, image, usedReferenceImage) => ({
    slot,
    path: image.filename,
    format: image.format,
    mimeType: mimeForFormat(image.format),
    usedReferenceImage,
    width: image.width,
    height: image.height,
    sizeBytes: image.sizeBytes,
    apiHttpStatus: image.httpStatus,
    responseContentType: image.responseContentType,
    responseEncoding: image.responseEncoding,
    payloadField: image.payloadField,
    actualNeuronUsage: image.actualNeuronUsage,
    sha256: image.sha256,
  });
  return {
    manifestVersion: 2,
    syntheticBatchId: BATCH_ID,
    sourceManifestPath: path.relative(ROOT, sourceManifestPath),
    sourceManifestSha256,
    model: MODEL,
    generatedAt,
    requestedDimensions: `${OUTPUT_SIZE}x${OUTPUT_SIZE}`,
    estimatedNeuronUsage: ESTIMATED_NEURONS,
    actualNeuronUsage: [first.actualNeuronUsage, second.actualNeuronUsage].every(Number.isFinite)
      ? first.actualNeuronUsage + second.actualNeuronUsage
      : null,
    profile: {
      syntheticRefId: profile.syntheticRefId,
      genderIdentity: profile.profile.genderIdentity,
      age: profile.profile.age,
      city: profile.location.city,
    },
    referenceImage: {
      field: 'input_image_0',
      sourcePath: first.filename,
      sourceSha256: first.sha256,
      sourceFormat: first.format,
      sentDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}`,
      sentFormat: first.format,
      preprocessing: `resized locally from saved image to ${REFERENCE_SIZE}x${REFERENCE_SIZE}; required because Cloudflare documents reference inputs strictly smaller than 512x512`,
    },
    photographs: [outputRecord(1, first, false), outputRecord(2, second, true)],
  };
}

function safeContentType(value) {
  return (value || 'unknown').split(';', 1)[0].trim().toLowerCase().slice(0, 80) || 'unknown';
}

export async function loadCloudflareEnv() {
  let info;
  let source;
  try {
    info = await stat(CREDENTIAL_FILE);
    requireCondition((info.mode & 0o077) === 0 && (typeof process.getuid !== 'function' || info.uid === process.getuid()), 'credential file must be owned by this user and have no group/other permissions (chmod 600).');
    source = await readFile(CREDENTIAL_FILE, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new RunnerError('credential file /opt/chocolate/.cloudflare-ai.env is missing.');
    if (error?.code === 'EACCES') throw new RunnerError('credential file cannot be read by this user.');
    throw error;
  }

  const loaded = new Map();
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    requireCondition(match, 'credential file contains an unsupported line; expected KEY=value entries.');
    const [, key] = match;
    if (!['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'].includes(key)) continue;
    requireCondition(!loaded.has(key), `credential file contains duplicate ${key} entries.`);
    const raw = match[2].trim();
    const quoted = raw.match(/^(["'])(.*)\1$/s);
    loaded.set(key, quoted ? quoted[2] : raw);
  }
  const accountId = loaded.get('CLOUDFLARE_ACCOUNT_ID');
  const token = loaded.get('CLOUDFLARE_API_TOKEN');
  requireCondition(/^[a-f0-9]{32}$/i.test(accountId || '') && Boolean(token), 'credential file must contain a valid account ID and API token.');
  return { accountId, token };
}

export async function callModel({ accountId, token, prompt, reference, seed, onRequest }) {
  const form = buildRequestForm({ prompt, reference, seed });
  let response;
  try {
    await onRequest?.();
    response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      redirect: 'error',
      signal: AbortSignal.timeout(180_000),
    });
  } catch (error) {
    throw new RunnerError(`Cloudflare request failed (${error?.name || 'network error'}); no retry was attempted.`);
  }

  const responseContentType = safeContentType(response.headers.get('content-type'));
  const responseBytes = Buffer.from(await response.arrayBuffer());
  requireCondition(responseBytes.length <= 50 * 1024 * 1024, 'Cloudflare response exceeded the 50 MiB safety limit; no retry was attempted.');
  const trimmedText = responseBytes.toString('utf8').trim();
  const likelyJson = responseContentType.includes('json') || trimmedText.startsWith('{') || trimmedText.startsWith('"');
  let payload = null;
  if (likelyJson) {
    try {
      payload = JSON.parse(trimmedText);
    } catch {
      throw new RunnerError(`Cloudflare HTTP ${response.status} body was not valid JSON (content-type=${responseContentType}, bytes=${responseBytes.length}); no retry was attempted.`);
    }
  }
  if (!response.ok || payload?.success === false || (Array.isArray(payload?.errors) && payload.errors.length > 0)) {
    throw new RunnerError(`Cloudflare returned HTTP ${response.status} (content-type=${responseContentType}, responseBytes=${responseBytes.length}); no retry was attempted.`);
  }

  let image;
  let responseEncoding;
  let declaredMime = null;
  let payloadField = 'raw-http-body';
  if (responseContentType.startsWith('image/') || detectImageFormat(responseBytes) !== 'unknown') {
    image = responseBytes;
    responseEncoding = 'raw-http-bytes';
  } else {
    const candidates = [
      ['result.image', payload?.result?.image],
      ['image', payload?.image],
      ['result', payload?.result],
      ['json-string', typeof payload === 'string' ? payload : undefined],
    ];
    const selected = candidates.find(([, value]) => typeof value === 'string');
    const decoded = selected ? decodeImageString(selected[1]) : null;
    if (!decoded) {
      const diagnostic = {
        httpStatus: response.status,
        contentType: responseContentType,
        responseBytes: responseBytes.length,
        jsonTopLevelKeys: payload && typeof payload === 'object' ? Object.keys(payload).slice(0, 12) : [],
        resultType: payload?.result === undefined ? 'absent' : typeof payload.result,
        imageFieldType: typeof (payload?.result?.image ?? payload?.image),
      };
      throw new RunnerError(`Cloudflare response had no decodable Base64 image; safe metadata=${JSON.stringify(diagnostic)}; no retry was attempted.`);
    }
    image = decoded.image;
    responseEncoding = decoded.encoding;
    declaredMime = decoded.declaredMime;
    payloadField = selected[0];
  }

  let inspected;
  try {
    inspected = inspectImage(image, { expectedWidth: OUTPUT_SIZE, expectedHeight: OUTPUT_SIZE });
  } catch (error) {
    const diagnostic = {
      httpStatus: response.status,
      contentType: responseContentType,
      responseBytes: responseBytes.length,
      payloadField,
      responseEncoding,
      declaredMime,
      decodedBytes: image.length,
      detectedFormat: detectImageFormat(image),
      validation: error.message,
    };
    throw new RunnerError(`Cloudflare image response failed local format, integrity, decode or dimension validation; safe metadata=${JSON.stringify(diagnostic)}; no retry was attempted.`);
  }
  const usage = payload?.result?.usage ?? payload?.usage ?? null;
  const actualNeuronUsage = [usage?.neurons, usage?.neuron_usage, usage?.total_neurons, payload?.result?.neurons]
    .find((value) => Number.isFinite(value)) ?? null;
  return {
    image,
    format: inspected.format,
    width: inspected.width,
    height: inspected.height,
    httpStatus: response.status,
    responseContentType,
    responseEncoding,
    payloadField,
    actualNeuronUsage,
  };
}

function validateRunConfiguration(outDir) {
  requireCondition(process.env.CLOUDFLARE_WORKERS_AI_PLAN === 'free', 'Workers AI plan must be confirmed as free.');
  const remainingText = process.env.CLOUDFLARE_FREE_NEURONS_REMAINING;
  if (remainingText) {
    const remaining = Number(remainingText);
    requireCondition(Number.isFinite(remaining) && remaining >= REQUIRED_REMAINING_NEURONS, `known free Neuron balance is below ${REQUIRED_REMAINING_NEURONS}; no API call was made.`);
  } else {
    requireCondition(process.env.CLOUDFLARE_FREE_PLAN_CONFIRMED === 'yes', 'quota is unknown; Free plan confirmation is required before inference.');
  }
  requireCondition(!outDir.split(path.sep).includes('..'), 'output path must not contain parent traversal.');
}

export async function writeTestManifestExclusive(outDir, testManifest) {
  const manifestPath = path.join(outDir, 'test-manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(testManifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return manifestPath;
}

async function main(args = process.argv.slice(2)) {
  const [mode, manifestArgument, outputArgument] = args;
  requireCondition(['--preflight', '--generate-test'].includes(mode), 'usage: node scripts/cloudflare-flux2-klein-test.mjs --preflight|--generate-test [manifest-path] [output-dir]');
  const credentials = await loadCloudflareEnv();
  const manifestPath = path.resolve(manifestArgument || DEFAULT_MANIFEST);
  const outDir = path.resolve(outputArgument || DEFAULT_OUT);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    throw new RunnerError(`cannot read/parse manifest at ${manifestPath} (${error?.name || 'file error'}).`);
  }
  const validated = validateManifest(manifest);
  const profile = validated.profiles[0];
  const sourceHash = sha256(await readFile(manifestPath));
  await requireNewOutputDirectory(outDir);

  if (mode === '--preflight') {
    console.log(JSON.stringify({
      readyForTwoImageTest: true,
      batchId: BATCH_ID,
      profiles: validated.profiles.length,
      women: validated.genderCounts.Woman,
      men: validated.genderCounts.Man,
      Delhi: validated.cityCounts.Delhi,
      Ghaziabad: validated.cityCounts.Ghaziabad,
      photoSlots: validated.slots,
      testProfileRef: profile.syntheticRefId,
      model: MODEL,
      imageCount: 2,
      requestedOutputDimensions: `${OUTPUT_SIZE}x${OUTPUT_SIZE}`,
      requestedReferenceDimensions: `${REFERENCE_SIZE}x${REFERENCE_SIZE}`,
      modelReferenceConstraint: 'reference input dimensions must be strictly smaller than 512x512',
      outputFilenamePattern: `${profile.syntheticRefId}__photo-{01,02}.{jpg,png} (extension follows detected image signature)`,
      testManifestFilename: 'test-manifest.json',
      estimatedNeuronsForBoth: ESTIMATED_NEURONS,
      minimumDashboardRemainingNeurons: REQUIRED_REMAINING_NEURONS,
      outputDirectory: outDir,
      manifestSha256: sourceHash,
      cloudflareCredentialsPresent: true,
      credentialsFileModeChecked: '600 or stricter; owner must match runner user',
    }, null, 2));
    return;
  }

  validateRunConfiguration(outDir);
  await mkdir(path.dirname(outDir), { recursive: true, mode: 0o700 });
  await mkdir(outDir, { recursive: false, mode: 0o700 });

  const firstResponse = await callModel({
    accountId: credentials.accountId,
    token: credentials.token,
    prompt: promptForFirst(profile),
  });
  const first = await writeImageExclusive(outDir, profile.syntheticRefId, 1, firstResponse.image);
  Object.assign(first, firstResponse);
  first.filename = path.basename(first.path);

  const reference = resizeImageForReference(await readFile(first.path), REFERENCE_SIZE);
  const secondResponse = await callModel({
    accountId: credentials.accountId,
    token: credentials.token,
    prompt: promptForReference(profile),
    reference,
  });
  requireCondition(sha256(first.image ?? await readFile(first.path)) !== sha256(secondResponse.image), 'the two generated image files are byte-identical.');
  const second = await writeImageExclusive(outDir, profile.syntheticRefId, 2, secondResponse.image);
  Object.assign(second, secondResponse);
  second.filename = path.basename(second.path);

  const testManifest = buildTestManifest({ sourceManifestPath: manifestPath, sourceManifestSha256: sourceHash, profile, first, second });
  const testManifestPath = await writeTestManifestExclusive(outDir, testManifest);
  console.log(JSON.stringify({
    status: 'two-image-test-generated',
    model: MODEL,
    outputDirectory: outDir,
    inferenceRequestsSent: 2,
    images: testManifest.photographs,
    estimatedNeuronUsage: ESTIMATED_NEURONS,
    actualNeuronUsage: testManifest.actualNeuronUsage,
    testManifest: testManifestPath,
  }, null, 2));
}

const isDirectExecution = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectExecution) {
  main().catch((error) => {
    console.error(`Stopped: ${error?.name || 'unexpected error'}: ${error?.message || 'unspecified failure'}; no automatic retry was attempted.`);
    process.exitCode = 1;
  });
}
