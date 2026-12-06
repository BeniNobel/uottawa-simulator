import { createAreas } from "./world/areas.ts";
import { CAMPUS_DATA } from "./data/campus.ts";

export function areas(ottawa, triton) {
  const area = createAreas({
    parent: document.body,
    anchors: CAMPUS_DATA.anchors,
    buildings: ottawa.data.buildings,
    origin: CAMPUS_DATA.origin,
    getPosition: () => ottawa.pos,
  });
  triton.onFrame(() =>
    area.update(
      !triton.title,
      !!ottawa.map?.isOpen() || !!triton.settings?.isOpen,
    ),
  );
  ottawa.area = area;
}
