// CPU benchmark kernel for the device probe (DESIGN.md §1.2). Runs in the sim worker.
import { dsin } from '../sim/dmath.ts';
import { buildGrid } from '../sim/grid.ts';
import { Rng } from '../sim/rng.ts';

/**
 * Wall time (ms) of this kernel on the reference Chromebook (i3-1115G4, Chrome).
 * Estimated as 1.6x the warm time in the development container (~50 ms); recalibrate in session 9
 * on the real device. A score of 1.0 means "as fast as the reference".
 */
export const REFERENCE_KERNEL_MS = 80;

export function runCpuKernel(): number {
  const r = new Rng(12345);
  let acc = 0;
  for (let i = 0; i < 2_000_000; i++) acc ^= r.u32();
  let s = 0;
  for (let i = 0; i < 200_000; i++) s += dsin(i * 0.001);
  const g = buildGrid(32);
  return acc + s + g.N;
}

export function cpuScore(ms: number): number {
  return REFERENCE_KERNEL_MS / Math.max(1, ms);
}
