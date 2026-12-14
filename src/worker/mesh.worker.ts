/// <reference lib="webworker" />
// Builds the grid and the render mesh off the main thread and transfers them.
import { buildGrid } from '../sim/grid.ts';
import { buildRenderMesh } from '../render/meshBuild.ts';
import { TEX_WIDTH, texHeight, type MeshRequest, type MeshResult } from './protocol.ts';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<MeshRequest>) => {
  const { f, k } = e.data;
  const t0 = performance.now();
  const g = buildGrid(f);
  const m = buildRenderMesh(g, k);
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
    type: 'mesh', f, k, N: g.N, T: g.T,
    pos: g.pos, nbrStart: g.nbrStart, nbr: g.nbr, hintRes: g.hintRes, hintCell: g.hintCell,
    lat: new Float32Array(g.lat), lon: new Float32Array(g.lon),
    texPos, texTri,
    vertexCount: m.vertexCount, codes: m.codes, index: m.index, chunkStart: m.chunkStart,
    chunkCenter: m.chunkCenter, chunkRadius: m.chunkRadius,
    ms: performance.now() - t0,
  };
  // getGrid caches; buildGrid does not, so these buffers are ours to transfer
  ctx.postMessage(res, [
    res.pos.buffer, res.nbrStart.buffer, res.nbr.buffer, res.hintCell.buffer, res.lat.buffer, res.lon.buffer,
    texPos.buffer, texTri.buffer, m.codes.buffer, m.index.buffer, m.chunkStart.buffer, m.chunkCenter.buffer, m.chunkRadius.buffer,
  ] as ArrayBuffer[]);
};
