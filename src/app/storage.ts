// IndexedDB persistence (DESIGN.md §1.5). Every call degrades gracefully when IndexedDB
// is unavailable (private browsing, sandboxed artifact frames).
import type { WorldSettings } from '../sim/settings.ts';

export const DB_NAME = 'worldgen';
export const DB_VERSION = 1;

export interface WorldRecord {
  id: string;
  name: string;
  seedCode: string;
  settings: WorldSettings;
  createdAt: number;
  updatedAt: number;
  year: number;
  era: string;
  fingerprint: string;
  formatVersion: number;
  bytes: number; // stored snapshot size
}

export interface SnapshotRecord {
  worldId: string;
  year: number;
  formatVersion: number;
  bytes: ArrayBuffer;
  gzip: boolean;
  fingerprint: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('worlds')) db.createObjectStore('worlds', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: ['worldId', 'year'] }).createIndex('worldId', 'worldId');
      if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: ['worldId', 'seq'] }).createIndex('worldId', 'worldId');
      if (!db.objectStoreNames.contains('milestones')) {
        const m = db.createObjectStore('milestones', { keyPath: 'id' });
        m.createIndex('worldId', 'worldId');
        m.createIndex('kind', 'kind');
      }
      if (!db.objectStoreNames.contains('prefs')) db.createObjectStore('prefs', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
  dbPromise.catch(() => (dbPromise = null));
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function gzip(bytes: ArrayBuffer): Promise<{ data: ArrayBuffer; gzip: boolean }> {
  if (typeof CompressionStream === 'undefined') return { data: bytes, gzip: false };
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return { data: await new Response(stream).arrayBuffer(), gzip: true };
}

async function gunzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function newWorldId(seedCode: string): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${seedCode}-${rand}`;
}

/** Saves a world snapshot. One record per world; one snapshot per (world, year). */
export async function saveWorld(rec: Omit<WorldRecord, 'bytes' | 'createdAt' | 'updatedAt'> & { createdAt?: number }, bytes: ArrayBuffer): Promise<WorldRecord> {
  const db = await openDb();
  const z = await gzip(bytes);
  const now = Date.now();
  const full: WorldRecord = { ...rec, createdAt: rec.createdAt ?? now, updatedAt: now, bytes: z.data.byteLength };
  const tx = db.transaction(['worlds', 'snapshots'], 'readwrite');
  tx.objectStore('worlds').put(full);
  const snap: SnapshotRecord = { worldId: rec.id, year: rec.year, formatVersion: rec.formatVersion, bytes: z.data, gzip: z.gzip, fingerprint: rec.fingerprint };
  tx.objectStore('snapshots').put(snap);
  await done(tx);
  return full;
}

export async function listWorlds(): Promise<WorldRecord[]> {
  const db = await openDb();
  const tx = db.transaction('worlds', 'readonly');
  const all = await request(tx.objectStore('worlds').getAll() as IDBRequest<WorldRecord[]>);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Latest snapshot bytes (uncompressed) of a world. */
export async function loadSnapshot(worldId: string): Promise<{ bytes: ArrayBuffer; year: number; fingerprint: string } | null> {
  const db = await openDb();
  const tx = db.transaction('snapshots', 'readonly');
  const all = await request(tx.objectStore('snapshots').index('worldId').getAll(worldId) as IDBRequest<SnapshotRecord[]>);
  if (all.length === 0) return null;
  const s = all.reduce((a, b) => (b.year > a.year ? b : a));
  return { bytes: s.gzip ? await gunzip(s.bytes) : s.bytes, year: s.year, fingerprint: s.fingerprint };
}

export async function deleteWorld(worldId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['worlds', 'snapshots'], 'readwrite');
  tx.objectStore('worlds').delete(worldId);
  const idx = tx.objectStore('snapshots').index('worldId');
  const keys = await request(idx.getAllKeys(worldId));
  for (const k of keys) tx.objectStore('snapshots').delete(k);
  await done(tx);
}

export async function getPref<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    const tx = db.transaction('prefs', 'readonly');
    const r = await request(tx.objectStore('prefs').get(key) as IDBRequest<{ key: string; value: T } | undefined>);
    return r?.value;
  } catch {
    return undefined;
  }
}

export async function setPref<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction('prefs', 'readwrite');
    tx.objectStore('prefs').put({ key, value });
    await done(tx);
  } catch {
    /* preferences are best-effort */
  }
}
