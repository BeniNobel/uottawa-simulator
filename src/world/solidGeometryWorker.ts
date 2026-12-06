import { buildSolidData, type SolidJob } from "./solidGeometry";

self.onmessage = (event: MessageEvent<SolidJob[]>) => {
  const data = buildSolidData(event.data);
  const buffers: ArrayBuffer[] = [data.vertices.buffer as ArrayBuffer,
    data.kinds.buffer as ArrayBuffer];
  for (const [, ids] of [...data.wallCells, ...data.surfaceCells])
    buffers.push(ids.buffer as ArrayBuffer);
  self.postMessage(data, { transfer: buffers });
};
