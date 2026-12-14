/// <reference lib="webworker" />
// Builds the grid and the lattice lookup table off the main thread and transfers them.
import { buildGrid } from '../sim/grid.ts';
import { buildLatticeTable } from '../render/lattice.ts';
import { TEX_WIDTH, texHeight, type MeshRequest, type MeshResult } from './protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<MeshRequest>) => {
  const { f } = e.data;
  const t0 = performance.now();
  const g = buildGrid(f);
  const table = buildLatticeTable(g);
  const latTable = new Uint32Array(TEX_WIDTH * texHeight(table.length));
  latTable.set(table);
  const texPos = new Float32Array(TEX_WIDTH * texHeight(g.N) * 4);
  for (let c = 0; c < g.N; c++) {
    texPos[c * 4] = g.pos[c * 3];
    texPos[c * 4 + 1] = g.pos[c * 3 + 1];
    texPos[c * 4 + 2] = g.pos[c * 3 + 2];
  }
  const texTri = new Uint32Array(TEX_WIDTH * texHeight(g.T) * 4);
  for (let t = 0; t < g.T; t++) {
    texTri[t * 4] = g.tri[t * 3];
    texTri[t * 4 + 1] = g.tri[t * 3 + 1];
    texTri[t * 4 + 2] = g.tri[t * 3 + 2];
  }
  const res: MeshResult = {
    type: 'mesh', f, N: g.N, T: g.T,
    pos: g.pos, nbrStart: g.nbrStart, nbr: g.nbr, hintRes: g.hintRes, hintCell: g.hintCell,
    lat: new Float32Array(g.lat), lon: new Float32Array(g.lon),
    texPos, texTri, latTable, latCount: table.length,
    ms: performance.now() - t0,
  };
  // buildGrid does not cache, so these buffers are ours to transfer
  ctx.postMessage(res, [
    res.pos.buffer, res.nbrStart.buffer, res.nbr.buffer, res.hintCell.buffer, res.lat.buffer, res.lon.buffer,
    texPos.buffer, texTri.buffer, latTable.buffer,
  ] as ArrayBuffer[]);
};
