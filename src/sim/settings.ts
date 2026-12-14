// World settings, presets and shareable seed codes (DESIGN.md §1.2, §3.1).
// Every slider is stored as a quantized integer step so a seed code reproduces it exactly.

import { dpow } from './dmath.ts';
import { Rng, fnv1a, type WorldSeed } from './rng.ts';

export type WorldSize = 'T' | 'XS' | 'S' | 'M' | 'L' | 'XL';
export const SIZES: WorldSize[] = ['T', 'XS', 'S', 'M', 'L', 'XL'];
export const SIZE_FREQ: Record<WorldSize, number> = { T: 4, XS: 32, S: 48, M: 64, L: 96, XL: 128 };
export const SIZE_LABEL: Record<WorldSize, string> = {
  T: 'Test (162 cells)',
  XS: 'Extra small (10,242 cells)',
  S: 'Small (23,042 cells)',
  M: 'Medium (40,962 cells)',
  L: 'Large (92,162 cells)',
  XL: 'Extra large (163,842 cells)',
};

export type StartMode = 'molten' | 'life' | 'people';
export const STARTS: StartMode[] = ['molten', 'life', 'people'];
export type Preset = 'realistic' | 'fantasy' | 'alien' | 'random' | 'custom';
export const PRESETS: Preset[] = ['realistic', 'fantasy', 'alien', 'random', 'custom'];

export interface Sliders {
  magic: number; // 0..15
  oddness: number; // 0..15
  suns: number; // 1..3
  moons: number; // 0..4
  gravity: number; // 0..15
  tilt: number; // 0..30  (3° steps)
  ocean: number; // 0..31
  dayLength: number; // 0..15
  planetSize: number; // 0..15
  harshness: number; // 0..15
}

export interface WorldSettings extends Sliders {
  seed: string; // 8 Crockford base-32 chars
  size: WorldSize;
  start: StartMode;
  preset: Preset;
}

export const SLIDER_RANGE: Record<keyof Sliders, [number, number]> = {
  magic: [0, 15],
  oddness: [0, 15],
  suns: [1, 3],
  moons: [0, 4],
  gravity: [0, 15],
  tilt: [0, 30],
  ocean: [0, 31],
  dayLength: [0, 15],
  planetSize: [0, 15],
  harshness: [0, 15],
};

export const PRESET_SLIDERS: Record<Exclude<Preset, 'random' | 'custom'>, Sliders> = {
  realistic: { magic: 0, oddness: 0, suns: 1, moons: 1, gravity: 8, tilt: 8, ocean: 22, dayLength: 6, planetSize: 8, harshness: 10 },
  fantasy: { magic: 11, oddness: 5, suns: 1, moons: 2, gravity: 7, tilt: 7, ocean: 20, dayLength: 6, planetSize: 9, harshness: 10 },
  alien: { magic: 2, oddness: 13, suns: 2, moons: 3, gravity: 10, tilt: 14, ocean: 17, dayLength: 9, planetSize: 6, harshness: 11 },
};

/** Physical values derived from the quantized sliders. */
export interface PlanetParams {
  magic: number; // 0..1
  oddness: number; // 0..1
  suns: number;
  moons: number;
  gravity: number; // g⊕
  tiltDeg: number;
  oceanFraction: number; // 0..1
  dayHours: number;
  radiusEarth: number; // R⊕
  radiusKm: number;
  harshness: number; // 0..1
  luminosity: number; // total, relative to Earth's insolation
}

export function planetParams(s: Sliders): PlanetParams {
  const radiusEarth = dpow(2, (s.planetSize - 8) / 6);
  return {
    magic: s.magic / 15,
    oddness: s.oddness / 15,
    suns: s.suns,
    moons: s.moons,
    gravity: dpow(2, (s.gravity - 8) / 4.5),
    tiltDeg: Math.min(90, s.tilt * 3),
    oceanFraction: s.ocean / 31,
    dayHours: 24 * dpow(2, (s.dayLength - 6) / 2.5),
    radiusEarth,
    radiusKm: 6371 * radiusEarth,
    harshness: s.harshness / 15,
    luminosity: 1 + 0.04 * (s.suns - 1),
  };
}

// ---------- Crockford base-32 ----------
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function normalizeCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s_]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

function encodeBits(value: number, bits: number): string {
  // value < 2^53, bits multiple of 5
  let out = '';
  let v = value;
  for (let i = 0; i < bits / 5; i++) {
    out = ALPHABET[v % 32] + out;
    v = Math.floor(v / 32);
  }
  return out;
}

function decodeChars(chars: string): number {
  let v = 0;
  for (const ch of chars) {
    const d = ALPHABET.indexOf(ch);
    if (d < 0) throw new Error(`invalid character '${ch}' in code`);
    v = v * 32 + d;
  }
  return v;
}

export function seedToWords(seed: string): WorldSeed {
  const v = decodeChars(normalizeCode(seed).padStart(8, '0').slice(-8));
  return { lo: v % 4294967296 >>> 0, hi: Math.floor(v / 4294967296) & 0xff };
}

export function isValidSeed(seed: string): boolean {
  const n = normalizeCode(seed);
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(n);
}

/** A random 8-character seed. `entropy` must come from the UI (crypto); the sim never calls this itself. */
export function seedFromEntropy(a: number, b: number): string {
  const v = (a >>> 0) + (b & 0xff) * 4294967296;
  return encodeBits(v, 40);
}

// ---------- packed settings code ----------
interface Field {
  key: keyof Sliders | 'size' | 'start' | 'preset';
  bits: number;
}
const FIELDS: Field[] = [
  { key: 'size', bits: 3 },
  { key: 'start', bits: 2 },
  { key: 'preset', bits: 3 },
  { key: 'magic', bits: 4 },
  { key: 'oddness', bits: 4 },
  { key: 'suns', bits: 2 },
  { key: 'moons', bits: 3 },
  { key: 'gravity', bits: 4 },
  { key: 'tilt', bits: 5 },
  { key: 'ocean', bits: 5 },
  { key: 'dayLength', bits: 4 },
  { key: 'planetSize', bits: 4 },
  { key: 'harshness', bits: 4 },
]; // 47 bits + 3-bit checksum = 50 bits = 10 chars

function fieldValue(s: WorldSettings, key: Field['key']): number {
  switch (key) {
    case 'size':
      return SIZES.indexOf(s.size);
    case 'start':
      return STARTS.indexOf(s.start);
    case 'preset':
      return PRESETS.indexOf(s.preset);
    case 'suns':
      return s.suns - 1;
    default:
      return s[key];
  }
}

export function encodeSettings(s: WorldSettings): string {
  let v = 0;
  for (const fd of FIELDS) {
    const x = fieldValue(s, fd.key);
    if (x < 0 || x >= (1 << fd.bits)) throw new Error(`setting ${fd.key} out of range`);
    v = v * (1 << fd.bits) + x;
  }
  const check = fnv1a(String(v)) & 7;
  v = v * 8 + check;
  return 'A' + encodeBits(v, 50);
}

/** Full shareable code: SEED-SETTINGS, e.g. 7KQ2MZ4P-A0K3F9C1XQ2. */
export function worldCode(s: WorldSettings): string {
  return `${normalizeCode(s.seed)}-${encodeSettings(s)}`;
}

export function parseWorldCode(code: string): WorldSettings {
  const clean = normalizeCode(code).replace(/[^0-9A-Z-]/g, '');
  const [seedPart, setPart] = clean.split('-');
  if (!seedPart || !isValidSeed(seedPart)) throw new Error('The seed must be 8 characters (letters and digits).');
  if (!setPart) return defaultSettings(seedPart);
  if (setPart[0] !== 'A' || setPart.length !== 11) throw new Error('Unknown settings code version.');
  let v = decodeChars(setPart.slice(1));
  const check = v % 8;
  v = Math.floor(v / 8);
  if ((fnv1a(String(v)) & 7) !== check) throw new Error('This code has a typo (checksum mismatch).');
  const vals: number[] = [];
  for (let i = FIELDS.length - 1; i >= 0; i--) {
    const m = 1 << FIELDS[i].bits;
    vals[i] = v % m;
    v = Math.floor(v / m);
  }
  const out: WorldSettings = { ...defaultSettings(seedPart) };
  FIELDS.forEach((fd, i) => {
    const x = vals[i];
    if (fd.key === 'size') out.size = SIZES[x] ?? 'M';
    else if (fd.key === 'start') out.start = STARTS[x] ?? 'molten';
    else if (fd.key === 'preset') out.preset = PRESETS[x] ?? 'custom';
    else if (fd.key === 'suns') out.suns = x + 1;
    else (out as unknown as Record<string, number>)[fd.key] = x;
  });
  return clampSettings(out);
}

export function clampSettings(s: WorldSettings): WorldSettings {
  const out = { ...s };
  for (const k of Object.keys(SLIDER_RANGE) as (keyof Sliders)[]) {
    const [lo, hi] = SLIDER_RANGE[k];
    out[k] = Math.max(lo, Math.min(hi, Math.round(out[k])));
  }
  return out;
}

export function defaultSettings(seed: string, size: WorldSize = 'M'): WorldSettings {
  return { seed: normalizeCode(seed), size, start: 'molten', preset: 'realistic', ...PRESET_SLIDERS.realistic };
}

/** Sliders for the 'random' preset, drawn deterministically from the seed. */
export function randomPresetSliders(seed: WorldSeed): Sliders {
  const r = Rng.stream(seed, 'preset.random');
  const pick = (lo: number, hi: number) => lo + r.int(hi - lo + 1);
  return {
    magic: r.chance(0.5) ? 0 : pick(1, 15),
    oddness: pick(0, 15),
    suns: r.chance(0.7) ? 1 : r.chance(0.7) ? 2 : 3,
    moons: pick(0, 4),
    gravity: pick(3, 13),
    tilt: pick(0, 30),
    ocean: pick(6, 29),
    dayLength: pick(2, 12),
    planetSize: pick(3, 13),
    harshness: pick(5, 14),
  };
}

export function applyPreset(s: WorldSettings, preset: Preset): WorldSettings {
  if (preset === 'custom') return { ...s, preset };
  if (preset === 'random') return { ...s, preset, ...randomPresetSliders(seedToWords(s.seed)) };
  return { ...s, preset, ...PRESET_SLIDERS[preset] };
}

const NAME_ON = ['ka', 've', 'lo', 'ri', 'tha', 'mu', 'sen', 'dor', 'ae', 'qui', 'zan', 'pel', 'or', 'ith', 'un', 'bra', 'sel', 'cor', 'ny', 'hal'];
const NAME_END = ['a', 'is', 'on', 'ara', 'eth', 'ia', 'os', 'une', 'ix', 'ar', 'el', 'ora'];

/** A pronounceable planet name derived from the seed (scholar naming). */
export function planetName(seed: WorldSeed): string {
  const r = Rng.stream(seed, 'name.planet');
  const n = 1 + r.int(2);
  let s = '';
  for (let i = 0; i < n; i++) s += NAME_ON[r.int(NAME_ON.length)];
  s += NAME_END[r.int(NAME_END.length)];
  return s[0].toUpperCase() + s.slice(1);
}
