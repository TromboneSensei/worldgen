import { describe, expect, it } from 'vitest';
import { thisLayerSections } from '../../src/app/layerinfo.ts';
import { BASES, OVERLAYS, normalizeLayers } from '../../src/render/layers.ts';
import type { CellInfo } from '../../src/worker/protocol.ts';

const cell = (over: Partial<CellInfo> = {}): CellInfo => ({
  cell: 1, latDeg: 10, lonDeg: 20, elev: 600, seaLevel: 0, tempMeanC: 14.2, tempAmpC: 6, precipMm: 820, biome: 'Temperate forest', plate: 3, crust: 'continental',
  crustAgeMyr: 900, thicknessKm: 38, discharge: 120, lakeDepth: 0, ice: 0, windE: 4, windN: -3, mana: 0, boundary: 'Interior', petMm: 700, gdd5: 2100, aridity: 1.17,
  coldestC: 6.1, warmestC: 22.4, zone: 'Oceanic', cloud: 0.4, volcanism: 0.2, orogeny: 0.1, plateSpeedCmYr: 3.4, plateHeadingDeg: 92, currentSpeed: 0, currentHeadingDeg: 0,
  isSea: false, biomeWhy: 'warm enough and wet enough for broadleaf forest',
  ...over,
} as CellInfo);

describe('"this layer" inspector rows', () => {
  it('every base and every overlay gives some rows on land and at sea', () => {
    for (const b of BASES) {
      expect(thisLayerSections(cell(), normalizeLayers({ base: b.id, overlays: [] })).length, b.id).toBeGreaterThan(0);
      expect(thisLayerSections(cell({ elev: -3000, isSea: true, currentSpeed: 0.3, currentHeadingDeg: 45 }), normalizeLayers({ base: b.id, overlays: [] })).length, b.id).toBeGreaterThan(0);
    }
    for (const o of OVERLAYS) {
      // a row a base already shows is not repeated, so try two unrelated bases
      const has = (base: 'elevation' | 'zones') =>
        thisLayerSections(cell(), normalizeLayers({ base, overlays: [{ id: o.id, opacity: 1 }] })).some((x) => x.title === o.name);
      expect(has('elevation') || has('zones'), o.id).toBe(true);
    }
  });
  it('never repeats a row across sections, and lists the base first', () => {
    const L = normalizeLayers({ base: 'plates', overlays: [{ id: 'boundaries', opacity: 1 }, { id: 'plateArrows', opacity: 1 }, { id: 'volcanoes', opacity: 1 }] });
    const s = thisLayerSections(cell(), L);
    const keys = s.flatMap((x) => x.rows.map(([k]) => k));
    expect(new Set(keys).size).toBe(keys.length);
    expect(s[0].title).toBe('Plates');
  });
  it('words depth and altitude, current, wind and plate motion sensibly', () => {
    const sea = thisLayerSections(cell({ elev: -2500, isSea: true, currentSpeed: 0.4, currentHeadingDeg: 90, plateSpeedCmYr: 0 }), normalizeLayers({ base: 'depth', overlays: [{ id: 'currents', opacity: 1 }, { id: 'plateArrows', opacity: 1 }] }));
    const flat = sea.flatMap((x) => x.rows);
    expect(flat.find(([k]) => k === 'Depth')).toBeTruthy();
    expect(flat.find(([k]) => k === 'Current')![1]).toMatch(/0\.40 m\/s toward E/);
    expect(flat.find(([k]) => k === 'Moving')![1]).toBe('almost still');
    const land = thisLayerSections(cell(), normalizeLayers({ base: 'elevation', overlays: [{ id: 'wind', opacity: 1 }] })).flatMap((x) => x.rows);
    expect(land.find(([k]) => k === 'Altitude')).toBeTruthy();
    expect(land.find(([k]) => k === 'Wind')![1]).toBe('from the NW, 5.0 m/s');
    expect(thisLayerSections(cell({ windE: 0.1, windN: 0.1 }), normalizeLayers({ base: 'natural', overlays: [{ id: 'wind', opacity: 1 }] })).flatMap((x) => x.rows).find(([k]) => k === 'Wind')![1]).toBe('calm');
  });
});

describe('food for people rows', () => {
  it('names each route, its capacity and whether a settlement could start', async () => {
    const { foodRows } = await import('../../src/app/layerinfo.ts');
    const life = { richness: 3 } as CellInfo['life'];
    expect(foodRows(cell({ isSea: true }))).toEqual([['Food for people', 'sea']]);
    expect(foodRows(cell({ life: null, food: null }))[0][1]).toBe('no life yet');
    const forageOnly = foodRows(cell({ life, food: { forage: 0.04, farm: 0, herd: 0, fish: 0, farming: false, herding: false, fishing: false, crops: 1, herds: 0, catches: 0 } }));
    expect(forageOnly[0]).toEqual(['Foraging could feed', '1 person per 25 km²']);
    expect(forageOnly.find(([k]) => k === 'Farming')![1]).toMatch(/needs two/);
    expect(forageOnly.at(-1)![1]).toMatch(/^no:/);
    const farm = foodRows(cell({ life, food: { forage: 0.04, farm: 24, herd: 0, fish: 0.2, farming: true, herding: false, fishing: true, crops: 3, herds: 0, catches: 2 } }));
    expect(farm.find(([k]) => k === 'Farming')![1]).toBe('24 people per km² (3 crop species in reach)');
    expect(farm.at(-1)![1]).toBe('yes, once its people learn farming or fishing');
  });
});
