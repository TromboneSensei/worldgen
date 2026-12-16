// "This layer" rows of the inspector (DESIGN.md §5.5): what the base map and each overlay say about
// the clicked place, in words. Pure, so it is tested without a browser.
import { OVERLAY_BY_ID, BASE_BY_ID, type LayerState } from '../render/layers.ts';
import type { CellInfo } from '../worker/protocol.ts';
import { formatElev } from './format.ts';

export interface InfoSection {
  title: string;
  rows: [string, string][];
}

const f0 = (x: number): string => Math.round(x).toLocaleString('en-US');
const deg = (c: number): string => `${c.toFixed(1)} °C`;
const compass = (d: number): string => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((d % 360) + 360) % 360) / 45) % 8];

function heightRow(c: CellInfo): [string, string] {
  const noSea = c.seaLevel < -1e8;
  const above = c.elev - (noSea ? 0 : c.seaLevel);
  return above < 0 && !noSea ? ['Depth', formatElev(-above)] : ['Altitude', formatElev(above)];
}
function aridityText(c: CellInfo): string {
  return c.aridity > 0 ? `${(c.aridity * 100).toFixed(0)} % (rain over potential evaporation)` : '—';
}
function windFrom(e: number, n: number): string {
  const sp = Math.hypot(e, n);
  if (sp < 0.3) return 'calm';
  return `from the ${compass((Math.atan2(-e, -n) * 180) / Math.PI)}, ${sp.toFixed(1)} m/s`;
}

/** Rows for one base id. */
function baseRows(id: string, c: CellInfo): [string, string][] {
  switch (id) {
    case 'natural':
      return [['Biome', c.biome], ['Why', c.biomeWhy]];
    case 'elevation':
    case 'relief':
    case 'depth':
      return [heightRow(c), ['Crust', `${c.crust}, ${c.thicknessKm.toFixed(0)} km thick`]];
    case 'temperature':
      return [
        ['Yearly mean', deg(c.tempMeanC)],
        ['Coldest month', deg(c.coldestC)],
        ['Warmest month', deg(c.warmestC)],
        ...(c.gdd5 > 0 ? ([['Growing degree-days', f0(c.gdd5)]] as [string, string][]) : []),
      ];
    case 'precipitation':
      return [['Rain and snow', `${f0(c.precipMm)} mm/yr`], ['Potential evaporation', c.petMm > 0 ? `${f0(c.petMm)} mm/yr` : '—'], ['Aridity', aridityText(c)]];
    case 'biome':
      return [['Biome', c.biome], ['Why', c.biomeWhy]];
    case 'zones':
      return [['Climate zone', c.zone], ['Yearly mean', deg(c.tempMeanC)], ['Rain', `${f0(c.precipMm)} mm/yr`], ['Aridity', aridityText(c)]];
    case 'plates':
      return plateRows(c);
  }
  return [];
}

function plateRows(c: CellInfo): [string, string][] {
  return [
    ['Plate', `#${c.plate}`],
    ['Moving', c.plateSpeedCmYr > 0.05 ? `${c.plateSpeedCmYr.toFixed(1)} cm/yr toward ${compass(c.plateHeadingDeg)}` : 'almost still'],
    ['Setting', c.boundary],
    ['Crust', `${c.crust}, ${c.thicknessKm.toFixed(0)} km, ${c.crustAgeMyr.toFixed(0)} Myr old`],
  ];
}

function overlayRows(id: string, c: CellInfo): [string, string][] {
  switch (id) {
    case 'rivers':
      return [['River flow', c.discharge >= 1 ? `${f0(c.discharge)} m³/s` : 'none here']];
    case 'lakes':
      return [['Lake', c.lakeDepth > 0.5 ? `${formatElev(c.lakeDepth)} deep` : 'none here']];
    case 'ice':
      return [['Ice cover', c.ice > 0.05 ? `${Math.round(c.ice * 100)} %` : 'none'], ['Coldest month', deg(c.coldestC)]];
    case 'contours':
      return [heightRow(c)];
    case 'crust':
      return [['Crust', `${c.crust}, ${c.thicknessKm.toFixed(0)} km thick, ${c.crustAgeMyr.toFixed(0)} Myr old`]];
    case 'plateTint':
    case 'boundaries':
    case 'plateArrows':
      return plateRows(c);
    case 'volcanoes':
      return [['Volcanism', c.volcanism > 0.05 ? `${Math.round(c.volcanism * 100)} % of the strongest` : 'none'], ['Setting', c.boundary]];
    case 'seismic':
      return [['Earthquake setting', c.boundary], ['Mountain-building', `${Math.round(c.orogeny * 100)} %`]];
    case 'tempFill':
    case 'isotherms':
      return [['Yearly mean', deg(c.tempMeanC)], ['Seasonal swing', `± ${c.tempAmpC.toFixed(1)} °C`]];
    case 'rainFill':
      return [['Rain and snow', `${f0(c.precipMm)} mm/yr`]];
    case 'zonesFill':
      return [['Climate zone', c.zone]];
    case 'biomeFill':
      return [['Biome', c.biome]];
    case 'clouds':
      return [['Cloud cover', `${Math.round(c.cloud * 100)} %`]];
    case 'wind':
      return [['Wind', windFrom(c.windE, c.windN)]];
    case 'richness':
      return c.life ? [['Species here', `${c.life.regionSpecies} ${c.isSea ? 'in the sea' : 'on land and in fresh water'}`], ['In the whole region', `${c.life.richness}`]] : [['Species here', 'no life yet']];
    case 'vegetation':
      if (c.isSea) return [['Plant cover', 'sea']];
      return c.life
        ? [['Plant cover', `${Math.round(c.life.cover * 100)} %`], ['Dominant producer', c.life.producer ? c.life.producer.name : 'none']]
        : [['Plant cover', 'no life yet']];
    case 'foodChain':
      return c.life ? [['Top of the food chain', c.life.topConsumer ? `${c.life.topConsumer.name} (${c.life.topConsumer.role.toLowerCase()})` : 'producers only']] : [['Top of the food chain', 'no life yet']];
    case 'lifeMarks': {
      if (!c.life) return [['Life here', 'none yet']];
      const rows: [string, string][] = [];
      if (c.life.forest) rows.push([c.life.forest.kind, c.life.forest.name]);
      if (c.life.topConsumer) rows.push(['Top animal here', `${c.life.topConsumer.name} (${c.life.topConsumer.role.toLowerCase()})`]);
      else if (c.life.producer) rows.push(['Commonest here', c.life.producer.name]);
      if (!rows.length) rows.push(['Life here', c.life.regionSpecies > 0 ? `${c.life.regionSpecies} species, all small` : 'none']);
      return rows;
    }
    case 'foodPotential':
      return foodRows(c);
    case 'speciesRange':
    case 'speciesEdge':
      if (!c.life || c.life.selectedDensity < 0) return [['Selected species', 'none: pick one in the Life panel']];
      return [['Selected species here', c.life.selectedDensity > 0 ? densityText(c.life.selectedDensity) : 'absent']];
    case 'polities':
    case 'borders':
    case 'polityLabels':
      if (!c.people) return [['State', noPeople(c)]];
      return [['State', c.people.polity ? `${c.people.polity.name} (${c.people.level})` : 'none: stateless land']];
    case 'cultures':
      return [['People', c.people?.culture ? c.people.culture.name : noPeople(c)]];
    case 'languages':
      if (!c.people?.language) return [['Language', noPeople(c)]];
      return [['Language', c.people.language.name], ...(c.people.word ? [['Local word', c.people.word] as [string, string]] : [])];
    case 'religions':
      return [['Faith', c.people ? (c.people.religion ? c.people.religion.name : 'folk beliefs') : noPeople(c)]];
    case 'popDensity':
      return [['People here', c.people ? `${Math.round(c.people.persons).toLocaleString('en-US')} (${peopleText(c.people.density)})` : noPeople(c)]];
    case 'settlements':
      return [['Settlement', c.people?.settlement ? `${c.people.settlement.name}, ${c.people.settlement.size}${c.people.settlement.pop ? ` of ${Math.round(c.people.settlement.pop).toLocaleString('en-US')}` : ''}` : 'none here']];
    case 'tradeRoutes':
      return [['Trade routes', c.people?.routes ? `${c.people.routes} through here` : 'none through here']];
    case 'warFronts':
    case 'battles':
      return [['At war', c.people?.wars.length ? c.people.wars.map((x) => x.name).join(', ') : 'not now']];
    case 'cityLights':
      return [['Lights', c.people?.settlement && c.people.settlement.pop ? `${c.people.settlement.size}${c.people.era ? ` of the ${c.people.era} age` : ''}` : c.people ? 'dark countryside' : 'no people']];
    case 'currents':
      return c.isSea ? [['Current', c.currentSpeed > 0.01 ? `${c.currentSpeed.toFixed(2)} m/s toward ${compass(c.currentHeadingDeg)}` : 'slack water']] : [['Current', 'land']];
  }
  return [];
}

function noPeople(c: CellInfo): string {
  return c.isSea ? 'sea' : 'no people here';
}

/** People per km², in words. */
function peopleText(k: number): string {
  if (k >= 10) return `${f0(k)} people per km²`;
  if (k >= 1) return `${k.toFixed(1)} people per km²`;
  if (k > 0) return `1 person per ${f0(1 / k)} km²`;
  return 'none';
}

/** The food-potential rows: what people could live on here, by route, and the bases in reach. */
export function foodRows(c: CellInfo): [string, string][] {
  if (c.isSea) return [['Food for people', 'sea']];
  const fd = c.food;
  if (!fd) return [['Food for people', c.life ? 'nothing to live on' : 'no life yet']];
  const rows: [string, string][] = [['Foraging could feed', peopleText(fd.forage)]];
  rows.push(['Farming', fd.farming ? `${peopleText(fd.farm)} (${fd.crops} crop species in reach)` : fd.crops === 1 ? 'one crop species in reach; farming needs two' : 'no crops in reach']);
  rows.push(['Herding', fd.herding ? `${peopleText(fd.herd)} (${fd.herds} herd animal${fd.herds === 1 ? '' : 's'} in reach)` : 'no herd animals in reach']);
  rows.push(['Fishing', fd.fishing ? `${peopleText(fd.fish)} (${fd.catches} catch species)` : 'no catch in reach']);
  rows.push(['Could found a settlement', fd.farming || fd.herding || fd.fishing ? 'yes, once its people learn ' + [fd.farming && 'farming', fd.herding && 'herding', fd.fishing && 'fishing'].filter(Boolean).join(' or ') : 'no: no food surplus possible here']);
  return rows;
}

/** Individuals per km², in words. */
export function densityText(d: number): string {
  if (d >= 1e6) return `${(d / 1e6).toPrecision(2)} million per km²`;
  if (d >= 100) return `${f0(d)} per km²`;
  if (d >= 1) return `${d.toPrecision(2)} per km²`;
  return `1 per ${f0(1 / d)} km²`;
}

/** Sections for the active base and overlays, no row repeated. */
export function thisLayerSections(c: CellInfo, L: LayerState): InfoSection[] {
  const out: InfoSection[] = [];
  const seen = new Set<string>();
  const add = (title: string, rows: [string, string][]): void => {
    const fresh = rows.filter(([k]) => !seen.has(k));
    for (const [k] of fresh) seen.add(k);
    if (fresh.length) out.push({ title, rows: fresh });
  };
  add(BASE_BY_ID[L.base].name, baseRows(L.base, c));
  for (const o of L.overlays) add(OVERLAY_BY_ID[o.id].name, overlayRows(o.id, c));
  return out;
}
