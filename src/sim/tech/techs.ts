// THE tech web (DESIGN.md §7). This is the only definition of techs. The simulation,
// the tech tree page, the encyclopedia and the validation tests all read this file.
// Adding an entry here adds the tech everywhere.

export type BranchId =
  | 'agriculture' | 'crafts' | 'metallurgy' | 'construction' | 'writing' | 'society' | 'sailing'
  | 'military' | 'science' | 'electrical' | 'orbital' | 'arcane' | 'biotech';

export const BRANCHES: { id: BranchId; name: string; color: string }[] = [
  { id: 'agriculture', name: 'Agriculture', color: '#8fcf5c' },
  { id: 'crafts', name: 'Crafts', color: '#d9a66b' },
  { id: 'metallurgy', name: 'Metallurgy', color: '#c98c5a' },
  { id: 'construction', name: 'Construction', color: '#b8a78f' },
  { id: 'writing', name: 'Writing', color: '#e8d38a' },
  { id: 'society', name: 'Society', color: '#e59bb8' },
  { id: 'sailing', name: 'Sailing', color: '#6ec3e8' },
  { id: 'military', name: 'Military', color: '#e86f5e' },
  { id: 'science', name: 'Science', color: '#9fb6ff' },
  { id: 'electrical', name: 'Electrical', color: '#ffd95e' },
  { id: 'orbital', name: 'Orbital', color: '#c7d4ff' },
  { id: 'arcane', name: 'Arcane', color: '#c18cff' },
  { id: 'biotech', name: 'Biotech', color: '#5fe0a8' },
];

export type EraId = 'stone' | 'ancient' | 'classical' | 'medieval' | 'earlymodern' | 'industrial' | 'modern' | 'future';
export const ERAS: { id: EraId; name: string }[] = [
  { id: 'stone', name: 'Stone Age' },
  { id: 'ancient', name: 'Ancient' },
  { id: 'classical', name: 'Classical' },
  { id: 'medieval', name: 'Medieval' },
  { id: 'earlymodern', name: 'Early Modern' },
  { id: 'industrial', name: 'Industrial' },
  { id: 'modern', name: 'Modern' },
  { id: 'future', name: 'Future' },
];

export type ResourceId =
  | 'domesticable_plant' | 'domesticable_animal' | 'river' | 'coast' | 'timber' | 'stone' | 'copper' | 'tin'
  | 'iron' | 'coal' | 'oil' | 'saltpeter' | 'sulfur' | 'gold' | 'rare_crystal' | 'mana' | 'uranium';

/**
 * Techs that give a reliable food surplus, and so let a settlement begin (DESIGN §2.6 item 6, the
 * food-surplus gate): farming, herding or fishing. Only these may carry a `settlement` effect.
 */
export const FOOD_SURPLUS_TECHS = ['cultivation', 'animal_husbandry', 'fishing'] as const;

export const RESOURCES: { id: ResourceId; name: string }[] = [
  { id: 'domesticable_plant', name: 'Domesticable plants' },
  { id: 'domesticable_animal', name: 'Domesticable animals' },
  { id: 'river', name: 'River' },
  { id: 'coast', name: 'Coast' },
  { id: 'timber', name: 'Timber' },
  { id: 'stone', name: 'Building stone' },
  { id: 'copper', name: 'Copper' },
  { id: 'tin', name: 'Tin' },
  { id: 'iron', name: 'Iron' },
  { id: 'coal', name: 'Coal' },
  { id: 'oil', name: 'Oil' },
  { id: 'saltpeter', name: 'Saltpeter' },
  { id: 'sulfur', name: 'Sulfur' },
  { id: 'gold', name: 'Gold' },
  { id: 'rare_crystal', name: 'Rare crystals' },
  { id: 'mana', name: 'Mana' },
  { id: 'uranium', name: 'Uranium' },
];

export type SettlementSize = 'village' | 'town' | 'city' | 'metropolis';
export const SETTLEMENT_SIZES: SettlementSize[] = ['village', 'town', 'city', 'metropolis'];
export type PolityLevel = 'band' | 'tribe' | 'chiefdom' | 'kingdom' | 'nation' | 'empire';
export const POLITY_LEVELS: PolityLevel[] = ['band', 'tribe', 'chiefdom', 'kingdom', 'nation', 'empire'];
export type Paradigm = 'electrical' | 'arcane' | 'biotech';
export const PARADIGMS: { id: Paradigm; name: string }[] = [
  { id: 'electrical', name: 'Electrical' },
  { id: 'arcane', name: 'Arcane' },
  { id: 'biotech', name: 'Grown biotech' },
];

export type RenderFeature =
  | 'roads' | 'rails' | 'canals' | 'cityLights' | 'satellites' | 'stations' | 'moonColony'
  | 'shieldDomes' | 'skyships' | 'bioluminescence' | 'seedShips';

export type TechEffect =
  | { type: 'carrying'; mult: number; where?: 'dry' | 'river' | 'coast' | 'any' }
  | { type: 'growth'; add: number }
  | { type: 'settlement'; size: SettlementSize }
  | { type: 'polity'; level: PolityLevel }
  | { type: 'military'; mult: number }
  | { type: 'research'; mult: number }
  | { type: 'seaRange'; cells: number }
  | { type: 'trade'; mult: number }
  | { type: 'stability'; add: number }
  | { type: 'urban'; frac: number }
  | { type: 'render'; feature: RenderFeature };

export interface SocietyReq {
  minPopulation?: number;
  minSettlement?: SettlementSize;
  minPolity?: PolityLevel;
}

export interface ResourceReq {
  id: ResourceId;
  access: 'territory' | 'trade';
}

export interface TechDef {
  id: string;
  name: string;
  branch: BranchId;
  era: EraId;
  cost: number;
  requires: {
    knowledge: string[];
    knowledgeAny?: string[][];
    society?: SocietyReq;
    resources?: ResourceReq[];
    minMagic?: number;
  };
  paradigmEntry?: Paradigm;
  branchPoint?: boolean;
  diffusibility: number;
  fragility: number;
  effects: TechEffect[];
  description: string;
}

const ERA_COST: Record<EraId, number> = {
  stone: 80, ancient: 400, classical: 1100, medieval: 2600, earlymodern: 5000, industrial: 11000, modern: 26000, future: 80000,
};

interface Opts {
  any?: string[][];
  society?: SocietyReq;
  res?: (ResourceId | [ResourceId, 'territory' | 'trade'])[];
  magic?: number;
  costMult?: number;
  entry?: Paradigm;
  branchPoint?: boolean;
  diff?: number;
  frag?: number;
  fx?: TechEffect[];
}

function t(id: string, name: string, branch: BranchId, era: EraId, knowledge: string[], description: string, o: Opts = {}): TechDef {
  return {
    id,
    name,
    branch,
    era,
    cost: Math.round(ERA_COST[era] * (o.costMult ?? 1)),
    requires: {
      knowledge,
      knowledgeAny: o.any,
      society: o.society,
      resources: o.res?.map((r) => (Array.isArray(r) ? { id: r[0], access: r[1] } : { id: r, access: 'territory' as const })),
      minMagic: o.magic,
    },
    paradigmEntry: o.entry,
    branchPoint: o.branchPoint,
    diffusibility: o.diff ?? 0.5,
    fragility: o.frag ?? 0.3,
    effects: o.fx ?? [],
    description,
  };
}

export const TECHS: readonly TechDef[] = [
  // ---------- Stone Age ----------
  t('control_of_fire', 'Control of Fire', 'crafts', 'stone', [], 'Keeping and making fire: warmth, cooking and protection from predators.', { diff: 0.9, frag: 0.02 }),
  t('stone_tools', 'Stone Tools', 'crafts', 'stone', [], 'Knapped blades, scrapers and points.', { diff: 0.9, frag: 0.02 }),
  t('oral_tradition', 'Oral Tradition', 'writing', 'stone', [], 'Stories, genealogies and knowledge kept in memory and song.', { diff: 0.8, frag: 0.05 }),
  t('foraging_lore', 'Foraging Lore', 'agriculture', 'stone', [], 'Deep knowledge of which plants and animals feed and heal.', { diff: 0.7, frag: 0.05, fx: [{ type: 'carrying', mult: 1.3 }] }),
  t('hunting_weapons', 'Hunting Weapons', 'military', 'stone', ['stone_tools'], 'Spears, spear-throwers and bows.', { fx: [{ type: 'military', mult: 1.2 }] }),
  t('cordage', 'Cordage', 'crafts', 'stone', ['stone_tools'], 'Twisted fibre rope and nets.', {}),
  t('rafts', 'Rafts', 'sailing', 'stone', ['stone_tools', 'cordage'], 'Lashed logs that cross rivers and short straits.', { fx: [{ type: 'seaRange', cells: 1 }] }),
  t('shamanism', 'Shamanism', 'society', 'stone', ['oral_tradition'], 'Specialists who speak with spirits and keep rites.', { fx: [{ type: 'stability', add: 0.02 }] }),
  t('pottery', 'Pottery', 'crafts', 'stone', ['control_of_fire'], 'Fired clay vessels for cooking and storage.', {}),
  t('cultivation', 'Cultivation', 'agriculture', 'stone', ['foraging_lore'], 'Sowing and harvesting domesticated plants. Permanent villages become possible.', {
    society: { minPopulation: 300 }, res: ['domesticable_plant'], costMult: 1.5, diff: 0.4, frag: 0.05,
    fx: [{ type: 'carrying', mult: 20 }, { type: 'settlement', size: 'village' }, { type: 'growth', add: 0.002 }],
  }),
  t('animal_husbandry', 'Animal Husbandry', 'agriculture', 'stone', ['foraging_lore', 'hunting_weapons'], 'Herding and breeding tame animals. A steady food income from the herds lets herding villages settle.', {
    res: ['domesticable_animal'], fx: [{ type: 'carrying', mult: 1.5 }, { type: 'settlement', size: 'village' }],
  }),
  t('fishing', 'Fishing', 'agriculture', 'stone', ['foraging_lore', 'cordage'], 'Nets, weirs and lines that take a reliable catch from the sea. Fishing villages can settle on the coast.', {
    res: ['coast'], fx: [{ type: 'carrying', mult: 3, where: 'coast' }, { type: 'settlement', size: 'village' }],
  }),
  t('pastoralism', 'Pastoralism', 'agriculture', 'stone', ['animal_husbandry'], 'Whole peoples living from mobile herds.', { fx: [{ type: 'carrying', mult: 3, where: 'dry' }] }),
  t('mana_sensing', 'Mana Sensing', 'arcane', 'stone', ['shamanism'], 'Feeling the currents of magic along the ley lines.', { magic: 0.05, res: ['mana'] }),

  // ---------- Ancient ----------
  t('food_storage', 'Granaries', 'agriculture', 'ancient', ['cultivation', 'pottery'], 'Sealed stores that carry a village through bad harvests.', {
    society: { minSettlement: 'village' }, fx: [{ type: 'stability', add: 0.03 }],
  }),
  t('mudbrick', 'Mudbrick', 'construction', 'ancient', ['cultivation'], 'Sun-dried brick houses and walls.', { society: { minSettlement: 'village' } }),
  t('irrigation', 'Irrigation', 'agriculture', 'ancient', ['cultivation'], 'Canals and ditches that water dry fields.', {
    society: { minSettlement: 'village' }, res: ['river'], fx: [{ type: 'carrying', mult: 1.6, where: 'dry' }, { type: 'render', feature: 'canals' }],
  }),
  t('plow', 'Plow', 'agriculture', 'ancient', ['cultivation', 'animal_husbandry'], 'Animal-drawn plows that break heavy soils.', { fx: [{ type: 'carrying', mult: 1.5 }] }),
  t('weaving', 'Weaving', 'crafts', 'ancient', ['cordage'], 'Looms, cloth and sails.', {}),
  t('sailing', 'Sailing', 'sailing', 'ancient', ['rafts', 'weaving'], 'Wind-driven boats that cross open water.', { fx: [{ type: 'seaRange', cells: 3 }, { type: 'trade', mult: 1.3 }] }),
  t('copper_working', 'Copper Working', 'metallurgy', 'ancient', ['control_of_fire', 'pottery'], 'Smelting and casting copper.', { res: ['copper'] }),
  t('bronze_working', 'Bronze Working', 'metallurgy', 'ancient', ['copper_working'], 'Alloying copper with tin for hard tools and weapons.', {
    res: ['copper', ['tin', 'trade']], fx: [{ type: 'military', mult: 1.3 }],
  }),
  t('wheel', 'The Wheel', 'construction', 'ancient', ['cultivation'], 'Wheels for carts and pottery.', { any: [['pottery', 'animal_husbandry']], society: { minSettlement: 'village' } }),
  t('proto_writing', 'Proto-writing', 'writing', 'ancient', ['oral_tradition', 'cultivation', 'pottery'], 'Tallies, seals and tokens that count grain and debts.', { society: { minSettlement: 'village' } }),
  t('writing', 'Writing', 'writing', 'ancient', ['proto_writing'], 'Signs that record speech: laws, letters and accounts.', {
    society: { minSettlement: 'town', minPolity: 'chiefdom' }, costMult: 1.3, frag: 0.5, fx: [{ type: 'research', mult: 1.5 }],
  }),
  t('calendar', 'Calendar', 'science', 'ancient', ['oral_tradition', 'cultivation'], 'Tracking the seasons by the sky to time sowing and festivals.', {}),
  t('social_hierarchy', 'Social Hierarchy', 'society', 'ancient', ['cultivation', 'shamanism'], 'Hereditary chiefs, nobles and tribute.', {
    society: { minPolity: 'tribe' }, fx: [{ type: 'polity', level: 'chiefdom' }],
  }),
  t('masonry', 'Masonry', 'construction', 'ancient', ['stone_tools', 'mudbrick'], 'Cut-stone building.', { res: [['stone', 'trade']] }),
  t('monumental_architecture', 'Monumental Architecture', 'construction', 'ancient', ['masonry', 'social_hierarchy'], 'Temples, pyramids and palaces built by organized labour.', {
    society: { minPolity: 'chiefdom', minPopulation: 5000 }, fx: [{ type: 'stability', add: 0.04 }],
  }),
  t('law_code', 'Law Code', 'society', 'ancient', ['writing', 'social_hierarchy'], 'Written laws and courts: the foundation of the state.', {
    society: { minPolity: 'chiefdom' }, fx: [{ type: 'polity', level: 'kingdom' }, { type: 'stability', add: 0.05 }],
  }),
  t('mathematics', 'Mathematics', 'science', 'ancient', ['writing', 'calendar'], 'Arithmetic, geometry and measurement.', { fx: [{ type: 'research', mult: 1.2 }] }),
  t('horse_riding', 'Riding', 'military', 'ancient', ['animal_husbandry'], 'Mounted herders, scouts and raiders.', { res: ['domesticable_animal'], fx: [{ type: 'military', mult: 1.2 }] }),
  t('chariots', 'Chariots', 'military', 'ancient', ['wheel', 'bronze_working', 'horse_riding'], 'Fast war carts of the bronze age.', { fx: [{ type: 'military', mult: 1.3 }] }),
  t('ritual_magic', 'Ritual Magic', 'arcane', 'ancient', ['mana_sensing', 'cultivation'], 'Group rites that shape mana into blessings and curses.', {
    society: { minSettlement: 'village' }, magic: 0.05, res: ['mana'], fx: [{ type: 'stability', add: 0.03 }],
  }),
  t('selective_breeding', 'Selective Breeding', 'biotech', 'ancient', ['cultivation', 'animal_husbandry'], 'Choosing seed and stock to improve crops and herds.', { fx: [{ type: 'carrying', mult: 1.2 }] }),

  // ---------- Classical ----------
  t('iron_working', 'Iron Working', 'metallurgy', 'classical', ['bronze_working'], 'Bloomery iron: cheap, plentiful metal.', { res: ['iron'], fx: [{ type: 'military', mult: 1.3 }, { type: 'carrying', mult: 1.2 }] }),
  t('alphabet', 'Alphabet', 'writing', 'classical', ['writing'], 'A few dozen letters that anyone can learn.', { fx: [{ type: 'research', mult: 1.2 }] }),
  t('currency', 'Currency', 'society', 'classical', ['writing', 'copper_working'], 'Coined money that eases trade and taxes.', { society: { minSettlement: 'town' }, fx: [{ type: 'trade', mult: 1.4 }] }),
  t('bureaucracy', 'Bureaucracy', 'society', 'classical', ['law_code', 'mathematics'], 'Salaried officials, censuses and provinces.', {
    society: { minPolity: 'kingdom' }, fx: [{ type: 'stability', add: 0.05 }],
  }),
  t('philosophy', 'Philosophy', 'science', 'classical', ['alphabet', 'mathematics'], 'Reasoned inquiry into nature, ethics and the state.', { society: { minSettlement: 'city' }, fx: [{ type: 'research', mult: 1.3 }] }),
  t('astronomy', 'Astronomy', 'science', 'classical', ['calendar', 'mathematics'], 'Mapping the motions of sun, moons and stars.', {}),
  t('navigation', 'Navigation', 'sailing', 'classical', ['sailing', 'astronomy'], 'Steering by the stars across open sea.', { res: ['coast'], fx: [{ type: 'seaRange', cells: 8 }] }),
  t('roads', 'Roads', 'construction', 'classical', ['masonry', 'wheel'], 'Paved highways that bind provinces together.', {
    society: { minPolity: 'kingdom' }, fx: [{ type: 'trade', mult: 1.3 }, { type: 'render', feature: 'roads' }],
  }),
  t('aqueducts', 'Aqueducts', 'construction', 'classical', ['masonry', 'mathematics'], 'Channels that bring clean water to large cities.', { society: { minSettlement: 'city' }, fx: [{ type: 'urban', frac: 0.04 }] }),
  t('medicine', 'Medicine', 'science', 'classical', ['foraging_lore', 'writing'], 'Recorded remedies, surgery and hygiene.', { fx: [{ type: 'growth', add: 0.001 }] }),
  t('glassmaking', 'Glassmaking', 'crafts', 'classical', ['pottery', 'cultivation'], 'Furnaces hot enough to melt sand into glass.', { society: { minSettlement: 'town' } }),
  t('engineering', 'Engineering', 'construction', 'classical', ['mathematics', 'wheel', 'masonry'], 'Cranes, siege engines and bridges.', { fx: [{ type: 'military', mult: 1.1 }] }),
  t('professional_army', 'Professional Army', 'military', 'classical', ['iron_working', 'bureaucracy'], 'Paid, drilled soldiers serving for years.', { fx: [{ type: 'military', mult: 1.5 }] }),
  t('crop_rotation', 'Crop Rotation', 'agriculture', 'classical', ['plow'], 'Alternating crops and fallow to keep soil fertile.', { fx: [{ type: 'carrying', mult: 1.4 }] }),
  t('enchanting', 'Enchanting', 'arcane', 'classical', ['ritual_magic', 'bronze_working'], 'Binding lasting spells into metal and stone.', { magic: 0.1, res: ['mana'], fx: [{ type: 'military', mult: 1.2 }] }),
  t('arcane_scholarship', 'Arcane Scholarship', 'arcane', 'classical', ['ritual_magic', 'writing'], 'Written grimoires and schools of magic.', {
    society: { minSettlement: 'town' }, magic: 0.1, fx: [{ type: 'research', mult: 1.2 }],
  }),

  // ---------- Medieval ----------
  t('steel', 'Steel', 'metallurgy', 'medieval', ['iron_working'], 'Carburized iron: springy, sharp, strong.', { res: ['iron', ['timber', 'trade']], fx: [{ type: 'military', mult: 1.3 }] }),
  t('paper', 'Paper', 'writing', 'medieval', ['writing', 'weaving'], 'Cheap writing material from pulped fibre.', { fx: [{ type: 'research', mult: 1.2 }] }),
  t('banking', 'Banking', 'society', 'medieval', ['currency', 'mathematics'], 'Credit, bills of exchange and interest.', { society: { minSettlement: 'city' }, fx: [{ type: 'trade', mult: 1.4 }] }),
  t('optics', 'Optics', 'science', 'medieval', ['glassmaking', 'mathematics'], 'Lenses, spectacles and the study of light.', {}),
  t('alchemy', 'Alchemy', 'science', 'medieval', ['philosophy', 'glassmaking'], 'Distillation and the transformation of substances.', {}),
  t('gunpowder', 'Gunpowder', 'military', 'medieval', ['alchemy'], 'Explosive powder of saltpeter, sulfur and charcoal.', { res: [['saltpeter', 'trade'], ['sulfur', 'trade']], fx: [{ type: 'military', mult: 1.4 }] }),
  t('windmills', 'Windmills', 'construction', 'medieval', ['engineering', 'crop_rotation'], 'Wind-powered mills for grain and pumping.', { fx: [{ type: 'carrying', mult: 1.15 }] }),
  t('universities', 'Universities', 'science', 'medieval', ['philosophy', 'paper'], 'Chartered schools of higher learning.', { society: { minSettlement: 'city' }, fx: [{ type: 'research', mult: 1.4 }] }),
  t('ocean_sailing', 'Ocean Sailing', 'sailing', 'medieval', ['navigation', 'engineering'], 'Deep-hulled ships that cross oceans.', { res: [['timber', 'trade'], 'coast'], fx: [{ type: 'seaRange', cells: 1000 }, { type: 'trade', mult: 1.5 }] }),
  t('thaumaturgy', 'Thaumaturgy', 'arcane', 'medieval', ['arcane_scholarship', 'enchanting', 'philosophy'], 'A systematic theory of magical force.', { magic: 0.15, res: ['mana'] }),
  t('herbal_symbiosis', 'Herbal Symbiosis', 'biotech', 'medieval', ['selective_breeding', 'medicine'], 'Cultivating plants and fungi that work together.', { fx: [{ type: 'carrying', mult: 1.2 }] }),

  // ---------- Early modern ----------
  t('printing', 'Printing', 'writing', 'earlymodern', ['paper', 'bronze_working'], 'Movable type: books for everyone.', { society: { minSettlement: 'city' }, frag: 0.2, fx: [{ type: 'research', mult: 1.5 }] }),
  t('national_identity', 'National Identity', 'society', 'earlymodern', ['printing', 'bureaucracy'], 'A shared written language and history: the nation.', {
    society: { minPolity: 'kingdom', minPopulation: 1_000_000 }, fx: [{ type: 'polity', level: 'nation' }, { type: 'stability', add: 0.05 }],
  }),
  t('cartography', 'Cartography', 'sailing', 'earlymodern', ['ocean_sailing', 'printing'], 'Accurate printed maps of the world.', { fx: [{ type: 'trade', mult: 1.2 }] }),
  t('firearms', 'Firearms', 'military', 'earlymodern', ['gunpowder', 'steel'], 'Muskets and cannon.', { fx: [{ type: 'military', mult: 1.6 }] }),
  t('scientific_method', 'Scientific Method', 'science', 'earlymodern', ['printing', 'optics', 'mathematics'], 'Experiment, measurement and published results. A civilization at this point chooses its path.', {
    society: { minSettlement: 'city' }, branchPoint: true, fx: [{ type: 'research', mult: 1.6 }],
  }),

  // ---------- Electrical paradigm ----------
  t('steam_power', 'Steam Power', 'electrical', 'industrial', ['scientific_method', 'steel'], 'Coal-fired engines that pump, spin and haul.', { res: ['coal'], entry: 'electrical' }),
  t('industrialization', 'Industrialization', 'electrical', 'industrial', ['steam_power', 'banking'], 'Factories, wage labour and mass production.', {
    society: { minPolity: 'nation', minPopulation: 1_000_000 }, fx: [{ type: 'urban', frac: 0.3 }, { type: 'growth', add: 0.006 }],
  }),
  t('railways', 'Railways', 'construction', 'industrial', ['steam_power', 'steel'], 'Iron roads and locomotives.', { res: ['coal', 'iron'], fx: [{ type: 'trade', mult: 1.6 }, { type: 'render', feature: 'rails' }] }),
  t('electricity', 'Electricity', 'electrical', 'industrial', ['scientific_method'], 'Generators, wires and electric light.', { res: [['copper', 'trade']], entry: 'electrical' }),
  t('telegraph', 'Telegraph', 'electrical', 'industrial', ['electricity'], 'Messages across continents in minutes.', { fx: [{ type: 'stability', add: 0.03 }] }),
  t('electric_grid', 'Electric Grid', 'electrical', 'modern', ['electricity', 'industrialization'], 'Power stations lighting whole cities.', { fx: [{ type: 'render', feature: 'cityLights' }] }),
  t('combustion_engine', 'Combustion Engine', 'electrical', 'modern', ['industrialization'], 'Oil-burning engines for cars, ships and tractors.', { res: [['oil', 'trade']], fx: [{ type: 'carrying', mult: 1.5 }] }),
  t('nuclear_power', 'Nuclear Power', 'electrical', 'modern', ['electric_grid', 'scientific_method'], 'Energy from splitting atoms.', { res: [['uranium', 'trade']] }),
  t('flight', 'Flight', 'orbital', 'modern', ['combustion_engine', 'engineering'], 'Powered aircraft.', {}),
  t('electronics', 'Electronics', 'electrical', 'modern', ['electric_grid'], 'Vacuum tubes, transistors and radio.', { fx: [{ type: 'research', mult: 1.4 }] }),
  t('computers', 'Computers', 'electrical', 'modern', ['electronics', 'mathematics'], 'Programmable calculating machines.', { fx: [{ type: 'research', mult: 1.8 }] }),
  t('rocketry', 'Rocketry', 'orbital', 'modern', ['flight', 'gunpowder', 'computers'], 'Liquid-fuel rockets with guidance.', {}),
  t('spaceflight', 'Spaceflight', 'orbital', 'modern', ['rocketry'], 'Reaching orbit and returning.', { society: { minPolity: 'nation', minPopulation: 10_000_000 }, costMult: 1.5, frag: 0.6 }),
  t('satellites', 'Satellites', 'orbital', 'modern', ['spaceflight'], 'Artificial moons for communication and observation.', { fx: [{ type: 'render', feature: 'satellites' }] }),
  t('space_station', 'Space Station', 'orbital', 'future', ['satellites'], 'Permanently crewed habitats in orbit.', { fx: [{ type: 'render', feature: 'stations' }] }),
  t('moon_colony', 'Moon Colony', 'orbital', 'future', ['space_station'], 'Settlements on a moon.', { fx: [{ type: 'render', feature: 'moonColony' }] }),

  // ---------- Arcane paradigm ----------
  t('arcane_engines', 'Arcane Engines', 'arcane', 'industrial', ['thaumaturgy', 'engineering', 'scientific_method'], 'Crystal-bound engines driven by mana instead of coal.', {
    magic: 0.15, res: ['mana', ['rare_crystal', 'trade']], entry: 'arcane',
  }),
  t('warding', 'Warding', 'arcane', 'industrial', ['arcane_engines'], 'Standing protective enchantments over districts.', { magic: 0.15, fx: [{ type: 'stability', add: 0.03 }] }),
  t('force_fields', 'Force Fields', 'arcane', 'modern', ['warding'], 'Barriers of pure force.', { magic: 0.2, fx: [{ type: 'military', mult: 1.5 }] }),
  t('shield_domes', 'Shield Domes', 'arcane', 'modern', ['force_fields'], 'Glowing domes that shelter whole cities.', { society: { minSettlement: 'city' }, magic: 0.2, fx: [{ type: 'render', feature: 'shieldDomes' }] }),
  t('skyships', 'Skyships', 'arcane', 'modern', ['arcane_engines', 'ocean_sailing'], 'Levitating ships that sail the air.', { magic: 0.2, fx: [{ type: 'render', feature: 'skyships' }, { type: 'trade', mult: 1.5 }] }),
  t('astral_voyage', 'Astral Voyage', 'orbital', 'future', ['skyships', 'force_fields', 'astronomy'], 'Warded skyships that rise beyond the sky.', {
    society: { minPolity: 'nation', minPopulation: 10_000_000 }, magic: 0.3, costMult: 1.5, fx: [{ type: 'render', feature: 'satellites' }],
  }),

  // ---------- Biotech paradigm ----------
  t('symbiotic_cultivation', 'Symbiotic Cultivation', 'biotech', 'industrial', ['herbal_symbiosis', 'scientific_method'], 'Engineered ecosystems of crops, fungi and microbes.', {
    res: ['domesticable_plant'], entry: 'biotech', fx: [{ type: 'carrying', mult: 2.2 }],
  }),
  t('living_architecture', 'Living Architecture', 'biotech', 'industrial', ['symbiotic_cultivation', 'engineering'], 'Grown buildings and glowing living streetlights.', { fx: [{ type: 'render', feature: 'bioluminescence' }, { type: 'urban', frac: 0.25 }] }),
  t('gene_shaping', 'Gene Shaping', 'biotech', 'modern', ['symbiotic_cultivation', 'medicine'], 'Directly reshaping heredity.', { fx: [{ type: 'growth', add: 0.002 }] }),
  t('grown_machines', 'Grown Machines', 'biotech', 'modern', ['gene_shaping', 'living_architecture'], 'Living organisms bred to do the work of machines.', { fx: [{ type: 'research', mult: 1.5 }] }),
  t('seed_ships', 'Seed Ships', 'orbital', 'future', ['grown_machines', 'astronomy'], 'Living vessels grown to survive the void.', {
    society: { minPolity: 'nation', minPopulation: 10_000_000 }, costMult: 1.5, fx: [{ type: 'render', feature: 'seedShips' }],
  }),
];
