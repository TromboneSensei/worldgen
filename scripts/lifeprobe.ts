// Life probe: prints a world's life every 100 Myr, then its life events and top species.
//   npx tsx scripts/lifeprobe.ts [size] [seed or world code] [end year]
import { InlineExecutor } from '../src/sim/jobs.ts';
import { defaultSettings, parseWorldCode } from '../src/sim/settings.ts';
import { Simulation } from '../src/sim/simulation.ts';
import { KINGDOM_NAMES, REALM_NAMES, TROPH_NAMES } from '../src/sim/life/species.ts';
const size = (process.argv[2] ?? 'XS') as any;
const seed = process.argv[3] ?? 'LIFE0001';
const end = Number(process.argv[4] ?? 4e9);
const sim = await Simulation.create(seed.includes('-') ? parseWorldCode(seed) : { ...defaultSettings(seed, size) }, new InlineExecutor());
let last = 0;
const t0 = performance.now();
let lifeMs = 0;
while (sim.world.t < end) {
  const a = performance.now();
  await sim.tick();
  const w = sim.world;
  if (w.t - last >= 100e6) {
    last = w.t;
    const L = w.life;
    if (!L) { console.log(`${(w.t/1e6).toFixed(0)} Myr no life  T? co2=${w.co2.toFixed(0)}`); continue; }
    const sp = L.sp;
    let alive = 0; const byK = [0,0,0,0]; const byR=[0,0,0,0]; const byT=[0,0,0,0,0,0];
    for (let s = 1; s < sp.n; s++) if (sp.died[s] < 0) { alive++; byK[sp.kingdom[s]]++; byR[sp.realm[s]]++; byT[sp.troph[s]]++; }
    let cov = 0, land = 0;
    for (let c = 0; c < w.grid.N; c++) if (w.f.elev[c] >= w.seaLevel) { land++; cov += L.plantCover[c]; }
    console.log(`${(w.t/1e6).toFixed(0)} Myr ever=${sp.n-1} alive=${alive} E=${L.nE} o2=${L.o2.toFixed(3)} K=${byK} R=${byR} T=${byT} cover=${(cov/Math.max(1,land)).toFixed(2)} co2=${w.co2.toFixed(0)} ms/tick=${((performance.now()-t0)/w.geoTicks).toFixed(1)}`);
  }
}
const ev = sim.world.events.filter(e => ['first_life','first_animals','first_land_life','first_land_animals','first_flight','mass_extinction','adaptive_radiation','sapience'].includes(e.type));
for (const e of ev) {
  const cs = (e.causes ?? []).map((q: number) => { const x = sim.world.events.find((y) => y.seq === q); return x ? `${x.type}:${JSON.stringify(x.data)}` : q; });
  console.log((e.year/1e6).toFixed(0), e.type, JSON.stringify(e.data), cs.join(' | '));
}
const sp = sim.world.life?.sp;
if (sp) { const ids=[]; for (let s=1;s<sp.n;s++) if (sp.died[s]<0) ids.push(s); ids.sort((a,b)=>sp.pop[b]*10**sp.logM[b]-sp.pop[a]*10**sp.logM[a]); for (const s of ids.slice(0,25)) console.log(s, sp.names[s], '|', sp.glosses[s], KINGDOM_NAMES[sp.kingdom[s]], REALM_NAMES[sp.realm[s]], TROPH_NAMES[sp.troph[s]], 'logM', sp.logM[s].toFixed(1), 'T', sp.Topt[s].toFixed(0), 'reg', sp.nReg[s], 'pop', sp.pop[s].toExponential(1), 'I', sp.intel[s].toFixed(2)); }
import { ORIGIN_TEXT } from '../src/sim/life/species.ts';
if (sp) { const o = new Map<string, number>(); for (let s = 1; s < sp.n; s++) { const k = REALM_NAMES[sp.realm[s]] + '/' + ORIGIN_TEXT[sp.origin[s]]; o.set(k, (o.get(k) ?? 0) + 1); } console.log([...o.entries()].sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${v} ${k}`).join('\n')); }
