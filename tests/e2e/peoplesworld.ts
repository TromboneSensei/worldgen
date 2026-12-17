// Makes the e2e's historic world: EARTH001 (size XS) from its first people through some history,
// saved to the path given. Deterministic, so every e2e run sees the same states and names.
//   node --experimental-strip-types tests/e2e/peoplesworld.ts <out.wgs> [years of history]
import { writeFileSync } from 'node:fs';
import { InlineExecutor } from '../../src/sim/jobs.ts';
import { serializeWorld } from '../../src/sim/serialize.ts';
import { defaultSettings } from '../../src/sim/settings.ts';
import { Simulation } from '../../src/sim/simulation.ts';

const out = process.argv[2];
const years = Number(process.argv[3] ?? 18000);
const sim = await Simulation.create({ ...defaultSettings('EARTH001', 'XS'), start: 'people' }, new InlineExecutor());
const w = sim.world;
while (!w.peoples && w.t < 5e9) await sim.tick();
if (!w.peoples) throw new Error('no people');
await sim.advanceTo(w.peoples.since + years);
await sim.settle();
writeFileSync(out, new Uint8Array(serializeWorld(w)));
console.log(`year ${years} of history, ${w.peoples.polities.filter((p, i) => i > 0 && p.ended < 0).length} polities, ${w.peoples.routes.length} routes`);
