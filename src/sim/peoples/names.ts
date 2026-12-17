// Coining names for peoples, polities, settlements, wars and battles (DESIGN.md §3.8 "Names"):
// compositional, in the namer's language, from what is actually at the place (a river, a coast,
// hills, forest), with a modifier drawn by hash. Names are NameRefs, so their spelling drifts with
// the language.

import { BIOME } from '../climate.ts';
import { RIVER_THRESHOLD } from '../hydrology.ts';
import { hash32 } from '../rng.ts';
import type { World } from '../world.ts';
import { AFFIX, CONCEPT, NAME_PARTS, type Concept } from '../lang/concepts.ts';
import { compound, derived, type Language, type NameRef } from '../lang/language.ts';

const pick = (list: readonly Concept[], h: number): number => CONCEPT[list[h % list.length]];

/** The landscape word for a cell: river, shore, lake, hill, mountain, forest, marsh, plain, desert, ice. */
export function featureAt(w: World, c: number): number {
  const f = w.f, g = w.grid;
  if (f.discharge[c] >= RIVER_THRESHOLD * 4) return CONCEPT.river;
  for (let q = g.nbrStart[c]; q < g.nbrStart[c + 1]; q++) {
    const n = g.nbr[q];
    if (f.elev[n] < w.seaLevel) return hash32(c, 7) % 3 === 0 ? CONCEPT.bay : CONCEPT.shore;
    if (f.lake[n] > 0.5) return CONCEPT.lake;
  }
  const h = f.elev[c] - w.seaLevel;
  if (h > 2500) return CONCEPT.mountain;
  if (h > 700) return CONCEPT.hill;
  switch (f.biome[c]) {
    case BIOME.taiga:
    case BIOME.temperateForest:
    case BIOME.temperateRainforest:
    case BIOME.tropicalSeasonal:
    case BIOME.rainforest:
      return CONCEPT.forest;
    case BIOME.wetland:
      return CONCEPT.marsh;
    case BIOME.hotDesert:
    case BIOME.coldDesert:
      return CONCEPT.desert;
    case BIOME.tundra:
    case BIOME.iceSheet:
      return CONCEPT.ice;
  }
  if (f.discharge[c] >= RIVER_THRESHOLD) return CONCEPT.ford;
  return hash32(c, 9) % 2 === 0 ? CONCEPT.field : CONCEPT.plain;
}

/** A people's name: a totem or landscape word + "-folk" ("Wolf-folk", "River-folk"). */
export function cultureName(L: Language, w: World, hearth: number, salt: number, year: number): NameRef {
  const h = hash32(L.key, salt, 0x63756c);
  const groups = [NAME_PARTS.animal, NAME_PARTS.sky, NAME_PARTS.colour];
  const base = h % 4 === 0 ? featureAt(w, hearth) : pick(groups[(h >>> 4) % groups.length], h >>> 8);
  return derived(L, base, AFFIX.people, year, w.peoples?.languages);
}

/** A polity's name: its people's word + "-land" for a chiefdom or more; the people's own name below. */
export function polityName(L: Language, cultureName: NameRef, state: boolean, year: number): NameRef {
  if (!state) return cultureName;
  return { lang: L.id, parts: [cultureName.parts[0], AFFIX.land], coined: year };
}

/** A settlement's name: a modifier and the place's landscape word, sometimes with "-stead". */
export function settlementName(L: Language, w: World, cell: number, salt: number, year: number): NameRef {
  const h = hash32(L.key, cell, salt, 0x736574);
  const groups = [NAME_PARTS.colour, NAME_PARTS.size, NAME_PARTS.quality, NAME_PARTS.animal, NAME_PARTS.divine];
  const mod = pick(groups[h % groups.length], h >>> 5);
  const head = featureAt(w, cell);
  return compound(L, mod, head, year, (h >>> 12) % 3 === 0 ? AFFIX.place : undefined, w.peoples?.languages);
}

/** A battle or war site with no settlement near: a modifier and the landscape word. */
export function siteName(L: Language, w: World, cell: number, salt: number, year: number): NameRef {
  const h = hash32(L.key, cell, salt, 0x73697465);
  const groups = [NAME_PARTS.colour, NAME_PARTS.size, NAME_PARTS.quality];
  return compound(L, pick(groups[h % groups.length], h >>> 5), featureAt(w, cell), year, undefined, w.peoples?.languages);
}
