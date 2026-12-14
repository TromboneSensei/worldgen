// Tech requirement logic (DESIGN.md §3.9, §7). Every acquisition, by any method,
// must pass assertAvailable: this is the single gate that keeps the kill criterion
// "a tech acquired without its requirements met" impossible.

import {
  POLITY_LEVELS, SETTLEMENT_SIZES, TECHS,
  FOOD_SURPLUS_TECHS, type Paradigm, type PolityLevel, type ResourceId, type SettlementSize, type TechDef,
} from './techs.ts';

export const TECH_COUNT = TECHS.length;
export const TECH_WORDS = Math.ceil(TECH_COUNT / 32);
const INDEX = new Map<string, number>(TECHS.map((t, i) => [t.id, i]));

export function techIndex(id: string): number {
  const i = INDEX.get(id);
  if (i === undefined) throw new Error(`unknown tech '${id}'`);
  return i;
}

export function techById(id: string): TechDef {
  return TECHS[techIndex(id)];
}

// ---------- bitsets ----------
export function newTechBits(): Uint32Array {
  return new Uint32Array(TECH_WORDS);
}
export function hasTech(bits: Uint32Array, i: number): boolean {
  return (bits[i >> 5] & (1 << (i & 31))) !== 0;
}
export function setTech(bits: Uint32Array, i: number): void {
  bits[i >> 5] |= 1 << (i & 31);
}
export function clearTech(bits: Uint32Array, i: number): void {
  bits[i >> 5] &= ~(1 << (i & 31));
}

// ---------- the civilization view used for requirement checks ----------
export interface CivTechState {
  known: Uint32Array;
  population: number;
  largestSettlement: SettlementSize | null;
  polityLevel: PolityLevel;
  territoryResources: ReadonlySet<ResourceId>;
  tradeResources: ReadonlySet<ResourceId>;
  worldMagic: number;
}

export type MissingReq =
  | { kind: 'knowledge'; tech: string }
  | { kind: 'knowledgeAny'; options: string[] }
  | { kind: 'population'; need: number; have: number }
  | { kind: 'settlement'; need: SettlementSize; have: SettlementSize | null }
  | { kind: 'polity'; need: PolityLevel; have: PolityLevel }
  | { kind: 'resource'; resource: ResourceId; access: 'territory' | 'trade' }
  | { kind: 'magic'; need: number; have: number };

export function missingRequirements(civ: CivTechState, tech: TechDef): MissingReq[] {
  const out: MissingReq[] = [];
  const r = tech.requires;
  for (const k of r.knowledge) if (!hasTech(civ.known, techIndex(k))) out.push({ kind: 'knowledge', tech: k });
  for (const group of r.knowledgeAny ?? []) {
    if (!group.some((k) => hasTech(civ.known, techIndex(k)))) out.push({ kind: 'knowledgeAny', options: group });
  }
  const s = r.society;
  if (s) {
    if (s.minPopulation !== undefined && civ.population < s.minPopulation) out.push({ kind: 'population', need: s.minPopulation, have: civ.population });
    if (s.minSettlement !== undefined) {
      const have = civ.largestSettlement ? SETTLEMENT_SIZES.indexOf(civ.largestSettlement) : -1;
      if (have < SETTLEMENT_SIZES.indexOf(s.minSettlement)) out.push({ kind: 'settlement', need: s.minSettlement, have: civ.largestSettlement });
    }
    if (s.minPolity !== undefined && POLITY_LEVELS.indexOf(civ.polityLevel) < POLITY_LEVELS.indexOf(s.minPolity)) {
      out.push({ kind: 'polity', need: s.minPolity, have: civ.polityLevel });
    }
  }
  for (const res of r.resources ?? []) {
    const ok = civ.territoryResources.has(res.id) || (res.access === 'trade' && civ.tradeResources.has(res.id));
    if (!ok) out.push({ kind: 'resource', resource: res.id, access: res.access });
  }
  if (r.minMagic !== undefined && civ.worldMagic < r.minMagic) out.push({ kind: 'magic', need: r.minMagic, have: civ.worldMagic });
  return out;
}

export function requirementsMet(civ: CivTechState, tech: TechDef): boolean {
  return missingRequirements(civ, tech).length === 0;
}

/** Indices of techs not yet known whose requirements are all met, ascending. */
export function availableTechs(civ: CivTechState): number[] {
  const out: number[] = [];
  for (let i = 0; i < TECH_COUNT; i++) {
    if (!hasTech(civ.known, i) && requirementsMet(civ, TECHS[i])) out.push(i);
  }
  return out;
}

export class TechRequirementError extends Error {}

/** The single acquisition gate. Throws if the tech is not available to this civilization. */
export function assertAvailable(civ: CivTechState, i: number): void {
  const tech = TECHS[i];
  if (!tech) throw new TechRequirementError(`no tech with index ${i}`);
  const miss = missingRequirements(civ, tech);
  if (miss.length > 0) throw new TechRequirementError(`${tech.id} acquired without requirements: ${JSON.stringify(miss)}`);
}

// ---------- graph analysis ----------
/** All techs in the knowledge closure (every knowledge requirement, transitively; knowledgeAny contributes all options). */
export function knowledgeClosure(id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop() as string;
    const tdef = techById(cur);
    const deps = [...tdef.requires.knowledge, ...(tdef.requires.knowledgeAny ?? []).flat()];
    for (const d of deps) {
      if (!out.has(d)) {
        out.add(d);
        stack.push(d);
      }
    }
  }
  return out;
}

/** Techs that must be known before `id`, counting only mandatory (all-of) knowledge edges. */
export function mandatoryClosure(id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop() as string;
    for (const d of techById(cur).requires.knowledge) {
      if (!out.has(d)) {
        out.add(d);
        stack.push(d);
      }
    }
  }
  return out;
}

/** The highest polity level any tech in the mandatory closure (or the tech itself) demands. */
export function impliedMinPolity(id: string): PolityLevel {
  let best = 0;
  for (const t of [id, ...mandatoryClosure(id)]) {
    const lvl = techById(t).requires.society?.minPolity;
    if (lvl) best = Math.max(best, POLITY_LEVELS.indexOf(lvl));
  }
  return POLITY_LEVELS[best];
}

/** The paradigm a tech belongs to: the paradigm of any entry tech in its mandatory closure. */
export function paradigmOf(id: string): Paradigm | null {
  for (const t of [id, ...mandatoryClosure(id)]) {
    const e = techById(t).paradigmEntry;
    if (e) return e;
  }
  return null;
}

/** Validates the invariants of DESIGN.md §7. Returns a list of problems (empty = valid). */
export function validateTechWeb(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const t of TECHS) {
    if (ids.has(t.id)) errors.push(`duplicate id ${t.id}`);
    ids.add(t.id);
  }
  for (const t of TECHS) {
    for (const k of [...t.requires.knowledge, ...(t.requires.knowledgeAny ?? []).flat()]) {
      if (!ids.has(k)) errors.push(`${t.id} requires unknown tech ${k}`);
    }
    if (t.branch === 'arcane' && !(t.requires.minMagic && t.requires.minMagic > 0)) {
      // arcane techs must need magic directly or through a mandatory arcane prerequisite
      const viaPrereq = [...mandatoryClosure(t.id)].some((k) => (techById(k).requires.minMagic ?? 0) > 0);
      if (!viaPrereq) errors.push(`arcane tech ${t.id} does not require magic`);
    }
  }
  if (errors.length) return errors;
  // DAG check (DFS colouring)
  const state = new Map<string, number>();
  const visit = (id: string, path: string[]): void => {
    const s = state.get(id) ?? 0;
    if (s === 1) {
      errors.push(`cycle: ${[...path, id].join(' -> ')}`);
      return;
    }
    if (s === 2) return;
    state.set(id, 1);
    const t = techById(id);
    for (const k of [...t.requires.knowledge, ...(t.requires.knowledgeAny ?? []).flat()]) visit(k, [...path, id]);
    state.set(id, 2);
  };
  for (const t of TECHS) visit(t.id, []);
  if (errors.length) return errors;
  // reachability from nothing, with every resource, maximum magic and unlimited society
  const known = newTechBits();
  const allRes = new Set<ResourceId>([
    'domesticable_plant', 'domesticable_animal', 'river', 'coast', 'timber', 'stone', 'copper', 'tin', 'iron',
    'coal', 'oil', 'saltpeter', 'sulfur', 'gold', 'rare_crystal', 'mana', 'uranium',
  ]);
  const civ: CivTechState = {
    known, population: 1e12, largestSettlement: 'metropolis', polityLevel: 'empire',
    territoryResources: allRes, tradeResources: allRes, worldMagic: 1,
  };
  for (;;) {
    const av = availableTechs(civ);
    if (av.length === 0) break;
    for (const i of av) setTech(known, i);
  }
  for (let i = 0; i < TECH_COUNT; i++) if (!hasTech(known, i)) errors.push(`${TECHS[i].id} is unreachable`);
  // the food-surplus gate: only farming, herding or fishing lets a settlement begin, and every tech
  // that needs settlements or a chiefdom requires one of them
  const surplus: readonly string[] = FOOD_SURPLUS_TECHS;
  for (const t of TECHS) {
    if (t.effects.some((f) => f.type === 'settlement') && !surplus.includes(t.id)) errors.push(`${t.id} founds settlements but is not a food-surplus tech`);
    const s = t.requires.society;
    const urban = s?.minSettlement !== undefined;
    const chief = s?.minPolity !== undefined && POLITY_LEVELS.indexOf(s.minPolity) >= POLITY_LEVELS.indexOf('chiefdom');
    if ((urban || chief) && !surplus.includes(t.id)) {
      const cl = mandatoryClosure(t.id);
      if (!surplus.some((id) => cl.has(id))) errors.push(`${t.id} needs settlements or a chiefdom but requires no food-surplus tech`);
    }
  }
  // no orbital capability without farming, writing and an organized state
  for (const t of TECHS.filter((x) => x.branch === 'orbital')) {
    const cl = mandatoryClosure(t.id);
    if (!cl.has('cultivation')) errors.push(`${t.id} does not require cultivation`);
    if (!cl.has('writing')) errors.push(`${t.id} does not require writing`);
    if (POLITY_LEVELS.indexOf(impliedMinPolity(t.id)) < POLITY_LEVELS.indexOf('kingdom')) errors.push(`${t.id} does not require an organized state`);
  }
  return errors;
}
