import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { Directory, File, Paths } from 'expo-file-system';

const CACHE_DIRECTORY = new Directory(Paths.cache, 'chocolate-profile-photos-v1');
const IMAGE_EXTENSIONS = ['jpg', 'webp', 'png'] as const;
const inFlight = new Map<string, Promise<string>>();

let activeAuthScope: string | null = null;
let cacheGeneration = 0;
let cacheQueue: Promise<void> = Promise.resolve();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = cacheQueue.then(operation, operation);
  cacheQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function hash(value: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, value);
}

function validImageBytes(bytes: Uint8Array, extension: string): boolean {
  if (extension === 'jpg') {
    return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  }
  if (extension === 'webp') {
    return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
  }
  return extension === 'png' && bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);
}

function extensionForMimeType(mimeType: string | null): typeof IMAGE_EXTENSIONS[number] | null {
  switch (mimeType?.split(';', 1)[0]?.trim().toLowerCase()) {
    case 'image/jpeg': return 'jpg';
    case 'image/webp': return 'webp';
    case 'image/png': return 'png';
    default: return null;
  }
}

async function activateScope(authScope: string): Promise<{ directory: Directory; generation: number }> {
  return enqueue(async () => {
    if (activeAuthScope !== authScope || !CACHE_DIRECTORY.exists) {
      if (CACHE_DIRECTORY.exists) CACHE_DIRECTORY.delete();
      CACHE_DIRECTORY.create({ intermediates: true, idempotent: true });
      activeAuthScope = authScope;
      cacheGeneration += 1;
    }
    const directory = new Directory(CACHE_DIRECTORY, authScope.slice(0, 24));
    directory.create({ intermediates: true, idempotent: true });
    return { directory, generation: cacheGeneration };
  });
}

async function findCachedImage(directory: Directory, key: string): Promise<string | null> {
  for (const extension of IMAGE_EXTENSIONS) {
    const file = new File(directory, `${key}.${extension}`);
    if (!file.exists) continue;
    try {
      if (validImageBytes(await file.bytes(), extension)) return file.uri;
    } catch {
      // An unreadable cache entry is discarded and fetched again below.
    }
    file.delete();
  }
  return null;
}

async function downloadImage(
  url: string,
  headers: Record<string, string>,
  authScope: string,
  key: string,
  directory: Directory,
  generation: number,
): Promise<string> {
  const cachedUri = await findCachedImage(directory, key);
  if (cachedUri) return cachedUri;

  const response = await expoFetch(url, { method: 'GET', headers: { Accept: 'image/*', ...headers } });
  if (!response.ok) throw new Error(`Photo request failed with HTTP ${response.status}.`);
  const extension = extensionForMimeType(response.headers.get('content-type'));
  if (!extension) throw new Error('The media endpoint returned an unsupported image type.');
  const bytes = await response.bytes();
  if (!validImageBytes(bytes, extension)) throw new Error('The downloaded profile photo is corrupt or incomplete.');
  if (activeAuthScope !== authScope || cacheGeneration !== generation) {
    throw new Error('Authentication changed while the profile photo was loading.');
  }

  const destination = new File(directory, `${key}.${extension}`);
  const temporary = new File(directory, `${key}.${extension}.part`);
  if (temporary.exists) temporary.delete();
  temporary.create({ intermediates: true });
  try {
    temporary.write(bytes);
    const savedBytes = await temporary.bytes();
    if (!validImageBytes(savedBytes, extension)) throw new Error('The cached profile photo did not pass image validation.');
    if (destination.exists) destination.delete();
    temporary.move(destination);
    return destination.uri;
  } catch (error) {
    if (temporary.exists) temporary.delete();
    throw error;
  }
}

/** Downloads authenticated profile media into the app-private, token-scoped Expo cache. */
export async function getAuthenticatedProfilePhotoUri(
  url: string,
  headers: Record<string, string>,
): Promise<string> {
  if (/^(file|content):\/\//i.test(url)) return url;
  const authorization = headers.Authorization ?? headers.authorization;
  if (!authorization) throw new Error('Authentication is required to load this photo.');

  const [authScope, imageKey] = await Promise.all([hash(authorization), hash(url)]);
  const { directory, generation } = await activateScope(authScope);
  const requestKey = `${authScope}:${imageKey}`;
  const pending = inFlight.get(requestKey);
  if (pending) return pending;

  const task = downloadImage(url, headers, authScope, imageKey, directory, generation);
  inFlight.set(requestKey, task);
  try {
    return await task;
  } finally {
    if (inFlight.get(requestKey) === task) inFlight.delete(requestKey);
  }
}

/** Removes a cache entry after React Native reports that its local image could not be decoded. */
export async function invalidateAuthenticatedProfilePhoto(
  url: string,
  headers: Record<string, string>,
): Promise<void> {
  const authorization = headers.Authorization ?? headers.authorization;
  if (!authorization || activeAuthScope !== await hash(authorization) || !CACHE_DIRECTORY.exists) return;
  const authScope = activeAuthScope;
  const imageKey = await hash(url);
  await enqueue(async () => {
    if (activeAuthScope !== authScope) return;
    const directory = new Directory(CACHE_DIRECTORY, authScope.slice(0, 24));
    for (const extension of IMAGE_EXTENSIONS) {
      const file = new File(directory, `${imageKey}.${extension}`);
      if (file.exists) file.delete();
    }
  });
}

/** Called on logout; private image files never survive into the next account session. */
export async function clearAuthenticatedProfilePhotoCache(): Promise<void> {
  await enqueue(async () => {
    cacheGeneration += 1;
    activeAuthScope = null;
    inFlight.clear();
    if (CACHE_DIRECTORY.exists) CACHE_DIRECTORY.delete();
  });
}
