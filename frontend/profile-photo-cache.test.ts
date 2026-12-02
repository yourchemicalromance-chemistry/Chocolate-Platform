import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, files, directories } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  files: new Map<string, Uint8Array>(),
  directories: new Set<string>(),
}));

vi.mock('expo/fetch', () => ({ fetch: fetchMock }));
vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) => {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0').repeat(8);
  },
}));
vi.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    constructor(parent: Directory | { uri: string }, name?: string) { this.uri = `${parent.uri}/${name ?? ''}`.replace(/\/$/, ''); }
    get exists() { return directories.has(this.uri); }
    create() { directories.add(this.uri); }
    delete() {
      directories.delete(this.uri);
      for (const key of [...directories]) if (key.startsWith(`${this.uri}/`)) directories.delete(key);
      for (const key of [...files.keys()]) if (key.startsWith(`${this.uri}/`)) files.delete(key);
    }
  }
  class File {
    uri: string;
    constructor(parent: Directory | File, name: string) { this.uri = `${parent.uri}/${name}`; }
    get exists() { return files.has(this.uri); }
    create() { files.set(this.uri, new Uint8Array()); }
    delete() { files.delete(this.uri); }
    write(bytes: Uint8Array) { files.set(this.uri, new Uint8Array(bytes)); }
    async bytes() { const value = files.get(this.uri); if (!value) throw new Error('missing file'); return new Uint8Array(value); }
    move(destination: File) { const value = files.get(this.uri); if (!value) throw new Error('missing file'); files.set(destination.uri, value); files.delete(this.uri); }
  }
  return { Directory, File, Paths: { cache: { uri: 'memory://cache' } } };
});

import {
  clearAuthenticatedProfilePhotoCache,
  getAuthenticatedProfilePhotoUri,
  invalidateAuthenticatedProfilePhoto,
} from './profile-photo-cache';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0x01, 0x02, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const url = 'https://api.example.invalid/media/discovery-profiles/user/asset/content';

function response(bytes: Uint8Array, type = 'image/jpeg') {
  return { ok: true, status: 200, headers: new Headers({ 'content-type': type }), bytes: async () => bytes };
}

describe('authenticated profile photo cache', () => {
  beforeEach(async () => {
    await clearAuthenticatedProfilePhotoCache();
    files.clear(); directories.clear(); fetchMock.mockReset();
  });

  it('sends authorization, validates JPEG bytes, and reuses the private cached file', async () => {
    fetchMock.mockResolvedValue(response(JPEG));
    const headers = { Authorization: 'Bearer account-a-token' };

    const first = await getAuthenticatedProfilePhotoUri(url, headers);
    const second = await getAuthenticatedProfilePhotoUri(url, headers);

    expect(first).toMatch(/\.jpg$/);
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(headers.Authorization);
    expect(fetchMock.mock.calls[0][1].headers.Accept).toBe('image/*');
  });

  it('isolates cache entries by login token and fetches again after an account switch', async () => {
    fetchMock.mockResolvedValue(response(JPEG));
    const first = await getAuthenticatedProfilePhotoUri(url, { Authorization: 'Bearer first-user' });
    const second = await getAuthenticatedProfilePhotoUri(url, { Authorization: 'Bearer second-user' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(first).not.toBe(second);
    expect([...files.keys()].filter((key) => key.endsWith('.jpg'))).toHaveLength(1);
  });

  it('invalidates a native-decode failure so the next render downloads a fresh copy', async () => {
    fetchMock.mockResolvedValue(response(JPEG));
    const headers = { Authorization: 'Bearer account-a-token' };
    const first = await getAuthenticatedProfilePhotoUri(url, headers);
    await invalidateAuthenticatedProfilePhoto(url, headers);
    const second = await getAuthenticatedProfilePhotoUri(url, headers);

    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the actual PNG signature and extension, independent of the requested URL', async () => {
    fetchMock.mockResolvedValue(response(PNG, 'image/png'));
    const result = await getAuthenticatedProfilePhotoUri(url, { Authorization: 'Bearer account-a-token' });
    expect(result).toMatch(/\.png$/);
  });

  it('rejects truncated, mismatched, or non-image responses without caching them', async () => {
    fetchMock.mockResolvedValueOnce(response(new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg'));
    await expect(getAuthenticatedProfilePhotoUri(url, { Authorization: 'Bearer account-a-token' })).rejects.toThrow(/corrupt or incomplete/);
    expect([...files.keys()].filter((key) => key.endsWith('.jpg'))).toHaveLength(0);

    fetchMock.mockResolvedValueOnce(response(JPEG, 'application/octet-stream'));
    await expect(getAuthenticatedProfilePhotoUri(url, { Authorization: 'Bearer account-a-token' })).rejects.toThrow(/unsupported image type/);
    expect([...files.keys()].filter((key) => key.endsWith('.jpg'))).toHaveLength(0);
  });

  it('does not send network requests for picker-owned file or content URIs', async () => {
    expect(await getAuthenticatedProfilePhotoUri('file:///private/photo.jpg', {})).toBe('file:///private/photo.jpg');
    expect(await getAuthenticatedProfilePhotoUri('content://media/photo/1', {})).toBe('content://media/photo/1');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
