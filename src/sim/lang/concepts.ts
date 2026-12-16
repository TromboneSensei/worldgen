// The core lexicon (DESIGN.md §3.8): about 200 concepts every language has a root for. Ids are
// stable (they key the roots, and saved names refer to them). Append only.

export const CONCEPTS = [
  // nature 0–39
  'water', 'river', 'lake', 'sea', 'mountain', 'hill', 'stone', 'sand', 'earth', 'field',
  'forest', 'tree', 'grass', 'flower', 'leaf', 'root', 'seed', 'fruit', 'island', 'shore',
  'valley', 'plain', 'marsh', 'desert', 'ice', 'snow', 'rain', 'wind', 'cloud', 'storm',
  'fire', 'smoke', 'ash', 'salt', 'spring', 'cave', 'cliff', 'bay', 'ford', 'wave',
  // sky and time 40–59
  'sun', 'moon', 'star', 'sky', 'day', 'night', 'dawn', 'dusk', 'year', 'summer',
  'winter', 'light', 'dark', 'thunder', 'east', 'west', 'north', 'south', 'dream', 'time',
  // colours and qualities 60–99
  'red', 'white', 'black', 'green', 'blue', 'yellow', 'grey', 'gold', 'silver', 'bright',
  'big', 'small', 'long', 'short', 'high', 'low', 'deep', 'wide', 'narrow', 'old',
  'new', 'young', 'good', 'bad', 'strong', 'weak', 'swift', 'slow', 'hot', 'cold',
  'wet', 'dry', 'holy', 'wild', 'sweet', 'bitter', 'quiet', 'loud', 'far', 'near',
  // people and society 100–139
  'person', 'man', 'woman', 'child', 'mother', 'father', 'friend', 'stranger', 'king', 'queen',
  'chief', 'priest', 'warrior', 'hunter', 'farmer', 'herder', 'fisher', 'smith', 'trader', 'elder',
  'people', 'tribe', 'clan', 'home', 'house', 'town', 'wall', 'gate', 'road', 'market',
  'temple', 'tomb', 'field-land', 'kingdom', 'law', 'war', 'peace', 'battle', 'gift', 'oath',
  // animals and plants 140–159
  'animal', 'bird', 'fish', 'snake', 'wolf', 'bear', 'deer', 'horse', 'ox', 'dog',
  'eagle', 'crow', 'lion', 'boar', 'grain', 'bread', 'milk', 'honey', 'herd', 'flock',
  // body and things 160–179
  'head', 'eye', 'hand', 'heart', 'blood', 'bone', 'mouth', 'tongue', 'name', 'word',
  'spear', 'bow', 'axe', 'boat', 'shield', 'crown', 'ring', 'cup', 'drum', 'song',
  // spirit and abstract 180–199
  'god', 'spirit', 'ghost', 'death', 'life', 'soul', 'luck', 'fate', 'mother-earth', 'sky-father',
  'first', 'last', 'one', 'two', 'three', 'many', 'all', 'self', 'other', 'end',
] as const;

export type Concept = (typeof CONCEPTS)[number];
export const CONCEPT = Object.fromEntries(CONCEPTS.map((c, i) => [c, i])) as Record<Concept, number>;
export const NCONCEPTS = CONCEPTS.length;

/** Grammatical morphemes (affixes). Their ids follow the concepts. */
export const AFFIX = {
  plural: 1000,
  genitive: 1001,
  place: 1002, // -place, -stead
  person: 1003, // -er, one who
  people: 1004, // -folk, the X people
  land: 1005, // -land
} as const;

/** Concept groups that names draw on. */
export const NAME_PARTS = {
  colour: ['red', 'white', 'black', 'green', 'blue', 'yellow', 'grey', 'gold', 'silver', 'bright'] as Concept[],
  size: ['big', 'small', 'long', 'high', 'deep', 'wide', 'old', 'new'] as Concept[],
  quality: ['good', 'strong', 'swift', 'holy', 'wild', 'sweet', 'quiet', 'far', 'first'] as Concept[],
  feature: ['river', 'lake', 'mountain', 'hill', 'stone', 'forest', 'field', 'shore', 'valley', 'plain', 'marsh', 'island', 'spring', 'bay', 'ford', 'cliff', 'cave'] as Concept[],
  animal: ['wolf', 'bear', 'deer', 'horse', 'ox', 'eagle', 'crow', 'lion', 'boar', 'fish', 'snake', 'bird'] as Concept[],
  sky: ['sun', 'moon', 'star', 'sky', 'dawn', 'thunder', 'wind', 'fire'] as Concept[],
  divine: ['god', 'spirit', 'sky-father', 'mother-earth', 'sun', 'moon'] as Concept[],
  person: ['king', 'queen', 'chief', 'priest', 'warrior', 'hunter', 'elder', 'mother', 'father'] as Concept[],
};

export function gloss(id: number): string {
  if (id >= 1000) return ['-s', "'s", '-stead', '-er', '-folk', '-land'][id - 1000] ?? '?';
  return CONCEPTS[id] ?? '?';
}
