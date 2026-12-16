// State fingerprint (DESIGN.md §2.5): two independent 32-bit Murmur-style lanes over
// a fixed sequence of words, printed as 16 hex digits.

import type { World } from './world.ts';

export class Hasher {
  private a = 0x2c1b3c6d;
  private b = 0x297a2d39;
  private n = 0;

  word(k: number): void {
    let x = Math.imul(k | 0, 0xcc9e2d51);
    x = (x << 15) | (x >>> 17);
    x = Math.imul(x, 0x1b873593);
    this.a ^= x;
    this.a = (this.a << 13) | (this.a >>> 19);
    this.a = (Math.imul(this.a, 5) + 0xe6546b64) | 0;
    let y = Math.imul(k ^ 0x5bd1e995, 0x85ebca6b);
    y = (y << 17) | (y >>> 15);
    y = Math.imul(y, 0xc2b2ae35);
    this.b ^= y;
    this.b = (this.b << 11) | (this.b >>> 21);
    this.b = (Math.imul(this.b, 9) + 0x7f4a7c15) | 0;
    this.n++;
  }

  f64(x: number): void {
    F64[0] = x;
    this.word(U32[0]);
    this.word(U32[1]);
  }

  array(arr: ArrayBufferView): void {
    const bytes = arr.byteLength;
    const words = bytes >> 2;
    const u = new Uint32Array(arr.buffer, arr.byteOffset, words);
    this.word(bytes);
    for (let i = 0; i < words; i++) this.word(u[i]);
    const rem = bytes & 3;
    if (rem) {
      const tail = new Uint8Array(arr.buffer, arr.byteOffset + words * 4, rem);
      let t = 0;
      for (let i = 0; i < rem; i++) t |= tail[i] << (8 * i);
      this.word(t);
    }
  }

  digest(): string {
    const fa = fmix(this.a ^ this.n);
    const fb = fmix(this.b ^ Math.imul(this.n, 31));
    return hex8(fa) + hex8(fb);
  }
}

const F64 = new Float64Array(1);
const U32 = new Uint32Array(F64.buffer);

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function hex8(x: number): string {
  return (x >>> 0).toString(16).padStart(8, '0');
}

/** Fingerprint of the simulation state that matters for determinism. */
export function fingerprint(w: World): string {
  const h = new Hasher();
  // 1. time and counters
  h.f64(w.t);
  h.word(w.geoTicks);
  // 2. plates
  const T = w.tect;
  for (let p = 0; p < T.Pcap; p++) {
    if (!T.alive[p]) continue;
    h.word(p);
    for (let i = 0; i < 4; i++) h.f64(T.quat[p * 4 + i]);
    for (let i = 0; i < 3; i++) h.f64(T.axis[p * 3 + i]);
    h.f64(T.omega[p]);
  }
  // 3. plate ids, elevation, sea level
  h.array(w.f.plate);
  h.array(w.f.elev);
  h.f64(w.seaLevel);
  h.f64(w.co2);
  // 4. populations: species region populations sorted by (species, region), plus the species
  //    table's evolving traits and O₂ (life, session 4)
  const L = w.life;
  if (L) {
    h.word(L.sp.n);
    h.word(L.nE);
    for (let i = 0; i < L.nE; i++) {
      h.word(L.eSp[i]);
      h.word(L.eReg[i]);
      h.f64(L.eN[i]);
    }
    for (let s = 1; s < L.sp.n; s++) {
      h.f64(L.sp.died[s]);
      h.f64(L.sp.Topt[s]);
      h.f64(L.sp.logM[s]);
      h.f64(L.sp.intel[s]);
    }
    h.f64(L.o2);
    h.array(L.plantCover);
  }
  // 4 (cont.), 5-6. peoples (session 5): population per cell, owner and culture per cell, then each
  //    polity by id: id, level, capital, ended, territory size, treasury, army, stability, and its
  //    tech bitset words; settlements' populations; languages' sound-change counts
  const P = w.peoples;
  if (P) {
    h.word(0x70656f70);
    h.array(P.pop);
    h.array(P.owner);
    h.array(P.culture);
    h.array(P.settlement);
    h.array(P.religion);
    const cells = new Int32Array(P.polities.length);
    for (let c = 0; c < P.owner.length; c++) if (P.owner[c]) cells[P.owner[c]]++;
    for (let i = 1; i < P.polities.length; i++) {
      const p = P.polities[i];
      h.word(i);
      h.word(p.level);
      h.word(p.capital);
      h.f64(p.ended);
      h.word(cells[i]);
      h.f64(p.treasury);
      h.f64(p.army);
      h.f64(p.stability);
      h.f64(p.progress);
      h.word(p.target);
      h.word(p.faith);
      for (let k = 0; k < p.tech.length; k++) h.word(p.tech[k]);
    }
    for (let i = 1; i < P.settlements.length; i++) h.f64(P.settlements[i].pop);
    for (let i = 1; i < P.languages.length; i++) h.word(P.languages[i].changes.length);
    h.word(P.cultures.length);
    h.word(P.wars.length);
    h.word(P.battles.length);
    h.word(P.decisionSeq);
    h.word(P.religions.length);
    h.word(P.plagues.length);
    h.word(P.routes.length);
    for (const r of P.routes) (h.word(r.a), h.word(r.b), h.word(r.path.length));
  }
  return h.digest();
}
