// The decision interface (DESIGN.md §4).
// Every choice an actor makes (a nation declares war, a tribe migrates, a civilization
// picks a tech) goes through a DecisionRequest answered by whichever Agent controls
// that actor. AI agents answer now; a PlayerAgent can take over any actor later.

export type ActorKind = 'band' | 'tribe' | 'polity' | 'culture' | 'person' | 'species';

export interface ActorRef {
  kind: ActorKind;
  id: number;
}

export function actorKey(a: ActorRef): string {
  return `${a.kind}:${a.id}`;
}

/** Every kind of decision, with the payload type of its options. */
export interface DecisionPayloads {
  chooseTech: { tech: string };
  chooseBranch: { paradigm: 'electrical' | 'arcane' | 'biotech' | 'none' };
  migrate: { toCell: number };
  adoptSubsistence: { mode: 'forage' | 'pastoral' | 'farm' };
  foundSettlement: { cell: number };
  declareWar: { target: number };
  makePeace: { target: number; terms: 'white' | 'cede' | 'tribute' };
  formAlliance: { target: number };
  tradeAgreement: { target: number };
  adoptFaith: { religion: number };
  vassalize: { target: number };
  suppressRebellion: { province: number; force: number };
  moveCapital: { settlement: number };
  buildInfrastructure: { cell: number; kind: 'road' | 'rail' | 'canal' | 'irrigation' | 'wall' | 'port' };
  doNothing: Record<string, never>;
}

export type DecisionKind = keyof DecisionPayloads;

export interface DecisionOption<K extends DecisionKind = DecisionKind> {
  /** Stable within the request. */
  id: string;
  /** Human-readable label (shown to a player). */
  label: string;
  /** Engine data used to carry out the choice. */
  payload: DecisionPayloads[K] | DecisionPayloads['doNothing'];
  /** Numeric inputs for AI scoring: expected gain, cost, risk, ... */
  features: Readonly<Record<string, number>>;
}

export interface DecisionRequest<K extends DecisionKind = DecisionKind> {
  /** Global, deterministic sequence number of this decision. */
  seq: number;
  year: number;
  kind: K;
  actor: ActorRef;
  /** The complete list of legal options. Never empty. */
  options: DecisionOption<K>[];
  /** Used when an agent fails or answers illegally. */
  defaultOptionId: string;
  /** Numbers describing the actor: culture values, power, treasury, ... */
  context: Readonly<Record<string, number>>;
}

export interface DecisionResponse {
  optionId: string;
  rationale?: string;
}

/** Deterministic randomness handed to agents (keyed by the decision's seq). */
export interface DecisionRng {
  float(): number;
  normal(): number;
}

/** Read-only access to the world that agents may use. Kept small so a player UI can implement it too. */
export interface WorldView {
  year: number;
  /** Arbitrary numeric query, e.g. view.query('polity.power', id). Unknown keys return NaN. */
  query(key: string, id: number): number;
}

export interface Agent {
  readonly id: string;
  readonly kind: 'ai' | 'player' | 'replay';
  /** Synchronous for AI; a Promise pauses the simulation at this decision (player control). */
  decide(req: DecisionRequest, view: WorldView, rng: DecisionRng): DecisionResponse | Promise<DecisionResponse>;
}

export interface DecisionRecord {
  seq: number;
  year: number;
  actor: ActorRef;
  kind: DecisionKind;
  optionId: string;
  agent: string;
  illegal?: string;
}
