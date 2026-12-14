import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import {
  BATCH_ID,
  ESTIMATED_NEURONS,
  MODEL,
  buildRequestForm,
  buildTestManifest,
  decodeImageString,
  detectImageFormat,
  extensionForFormat,
  inspectImage,
  mimeForFormat,
  requireNewOutputDirectory,
  resizeImageForReference,
  sha256,
  validateManifest,
  writeImageExclusive,
  writeTestManifestExclusive,
} from './cloudflare-flux2-klein-test.mjs';

const require = createRequire(import.meta.url);
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const manifest = JSON.parse(await readFile(new URL('../profiles-choc50-v1.json', import.meta.url), 'utf8'));
const validManifest = validateManifest(manifest);
const profile = validManifest.profiles[0];

function pixels(width, height, variant = 0) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      data[index] = (x * 3 + variant * 31) % 256;
      data[index + 1] = (y * 5 + variant * 17) % 256;
      data[index + 2] = (x + y + variant * 47) % 256;
      data[index + 3] = 255;
    }
  }
  return data;
}

const pngFixture = (width = 512, height = 512, variant = 0) => PNG.sync.write({ width, height, data: pixels(width, height, variant) });
const jpegFixture = (width = 512, height = 512, variant = 0) => jpeg.encode({ width, height, data: pixels(width, height, variant) }, 90).data;

test('manifest contains choc50-v1, 50 profiles, 28 women, 22 men and 100 slots', () => {
  assert.equal(manifest.syntheticBatchId, BATCH_ID);
  assert.equal(validManifest.profiles.length, 50);
  assert.deepEqual(validManifest.genderCounts, { Woman: 28, Man: 22 });
  assert.deepEqual(validManifest.cityCounts, { Delhi: 25, Ghaziabad: 25 });
  assert.equal(validManifest.slots, 100);
  assert.ok(validManifest.profiles.every((entry) => entry.photos.items.length === 2));
});

test('model configuration matches the intended two inference cost and exact model', () => {
  assert.equal(MODEL, '@cf/black-forest-labs/flux-2-klein-4b');
  assert.equal(ESTIMATED_NEURONS, 57.47);
});

test('decodes Base64 and image data URIs for local JPEG and PNG fixtures', () => {
  for (const bytes of [jpegFixture(), pngFixture()]) {
    const base64 = bytes.toString('base64');
    const decoded = decodeImageString(base64);
    assert.ok(decoded);
    assert.deepEqual(decoded.image, bytes);
    const dataUri = decodeImageString(`data:${mimeForFormat(detectImageFormat(bytes))};base64,${base64}`);
    assert.ok(dataUri);
    assert.deepEqual(dataUri.image, bytes);
    assert.equal(inspectImage(decoded.image, { expectedWidth: 512, expectedHeight: 512 }).format, detectImageFormat(bytes));
  }
  assert.equal(decodeImageString('not-base64!'), null);
});

test('detects JPEG and PNG signatures and maps each format to its real extension', () => {
  assert.equal(detectImageFormat(jpegFixture()), 'jpeg');
  assert.equal(detectImageFormat(pngFixture()), 'png');
  assert.equal(extensionForFormat('jpeg'), '.jpg');
  assert.equal(extensionForFormat('png'), '.png');
  assert.throws(() => extensionForFormat('unknown'), /unsupported generated image format/);
});

test('validates decoded image dimensions and rejects mismatches', () => {
  assert.deepEqual(
    (({ format, width, height }) => ({ format, width, height }))(inspectImage(pngFixture())),
    { format: 'png', width: 512, height: 512 },
  );
  assert.deepEqual(
    (({ format, width, height }) => ({ format, width, height }))(inspectImage(jpegFixture())),
    { format: 'jpeg', width: 512, height: 512 },
  );
  assert.throws(() => inspectImage(pngFixture(256, 512), { expectedWidth: 512, expectedHeight: 512 }), /expected 512/);
});

test('rejects corrupted CRC, truncated and invalid PNG/JPEG payloads', () => {
  const png = pngFixture();
  const brokenCrc = Buffer.from(png);
  brokenCrc[brokenCrc.length - 5] ^= 0x01;
  assert.throws(() => inspectImage(brokenCrc), /CRC is invalid/);
  assert.throws(() => inspectImage(png.subarray(0, png.length - 8)), /truncated|missing its terminal IEND/);
  assert.throws(() => inspectImage(Buffer.from('not an image')), /signature is unsupported or invalid/);
  const jpegBytes = jpegFixture();
  assert.throws(() => inspectImage(jpegBytes.subarray(0, jpegBytes.length - 2)), /truncated or missing its terminal EOI/);
  assert.throws(() => inspectImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), /cannot be decoded|invalid dimensions/);
});

test('resizes the saved first image to a valid sub-512 reference and builds exact multipart field', async () => {
  for (const input of [pngFixture(), jpegFixture()]) {
    const resized = resizeImageForReference(input, 448);
    const inspected = inspectImage(resized, { expectedWidth: 448, expectedHeight: 448 });
    assert.equal(inspected.format, detectImageFormat(input));
    const form = buildRequestForm({ prompt: 'local test prompt', reference: resized });
    assert.equal(form.get('width'), '512');
    assert.equal(form.get('height'), '512');
    assert.equal(form.get('prompt'), 'local test prompt');
    const imageField = form.get('input_image_0');
    assert.ok(imageField);
    assert.equal(imageField.type, mimeForFormat(inspected.format));
    assert.equal(imageField.name, `reference${extensionForFormat(inspected.format)}`);
    assert.deepEqual(Buffer.from(await imageField.arrayBuffer()), resized);
  }
});

test('writes format-specific files exclusively and refuses overwrites', async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'choc-image-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const outputDirectory = path.join(directory, 'not-created-yet');
  await requireNewOutputDirectory(outputDirectory);
  await mkdir(outputDirectory, { mode: 0o700 });
  await assert.rejects(requireNewOutputDirectory(outputDirectory), /refusing to overwrite/);
  const png = pngFixture();
  const jpegBytes = jpegFixture();
  const pngRecord = await writeImageExclusive(outputDirectory, 'ref-001', 1, png);
  const jpegRecord = await writeImageExclusive(outputDirectory, 'ref-001', 2, jpegBytes);
  assert.equal(pngRecord.filename, 'ref-001__photo-01.png');
  assert.equal(jpegRecord.filename, 'ref-001__photo-02.jpg');
  assert.equal((await stat(pngRecord.path)).size, png.length);
  assert.equal((await stat(jpegRecord.path)).size, jpegBytes.length);
  await assert.rejects(writeImageExclusive(outputDirectory, 'ref-001', 2, jpegBytes), { code: 'EEXIST' });

  const first = { ...pngRecord, actualNeuronUsage: null, httpStatus: 200, responseContentType: 'application/json', responseEncoding: 'base64', payloadField: 'result.image' };
  const second = { ...jpegRecord, actualNeuronUsage: null, httpStatus: 200, responseContentType: 'application/json', responseEncoding: 'base64', payloadField: 'result.image' };
  const generated = buildTestManifest({ sourceManifestPath: '/opt/chocolate/profiles-choc50-v1.json', sourceManifestSha256: 'abc', profile, first, second, generatedAt: '2026-11-27T00:00:00.000Z' });
  assert.equal(generated.photographs[0].format, 'png');
  assert.equal(generated.photographs[0].path.endsWith('.png'), true);
  assert.equal(generated.photographs[1].format, 'jpeg');
  assert.equal(generated.photographs[1].path.endsWith('.jpg'), true);
  assert.equal(generated.referenceImage.field, 'input_image_0');
  assert.equal(generated.actualNeuronUsage, null);
  assert.equal(generated.photographs[0].sha256, sha256(png));
  const manifestPath = await writeTestManifestExclusive(outputDirectory, generated);
  assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')), generated);
  await assert.rejects(writeTestManifestExclusive(outputDirectory, generated), { code: 'EEXIST' });
});
