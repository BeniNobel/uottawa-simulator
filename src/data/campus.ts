import type { CampusData } from "../world/schema";

export const CAMPUS_DATA: CampusData = {
  version: 1,
  origin: [-75.68631246685982, 45.42435359720884], // Tabaret Hall

  anchors: [
    {
      code: "TBT",
      name: "Tabaret Hall",
      coordinates: [-75.68631246685982, 45.42435359720884],
    },
    {
      code: "DMS",
      name: "Desmarais Hall",
      coordinates: [-75.68716272711754, 45.42400533191114],
    },
    {
      code: "UCU",
      name: "Jock Turcot University Centre",
      coordinates: [-75.683881, 45.422612],
    },
    {
      code: "CRX",
      name: "Learning Crossroads",
      coordinates: [-75.6819860637188, 45.42241646188843],
    },
    {
      code: "FSS",
      name: "Social Sciences Building",
      coordinates: [-75.6838783621788, 45.42172461173702],
    },
    {
      code: "STE",
      name: "S.I.T.E. Building",
      coordinates: [-75.67864939570427, 45.419387319207],
    },
    {
      code: "UOT",
      name: "uOttawa Station",
      coordinates: [-75.6823615, 45.4205686],
    },
    {
      code: "LST",
      name: "Lees Station",
      coordinates: [-75.6706241, 45.4164162],
    },
    {
      code: "LEES",
      name: "Lees Campus",
      coordinates: [-75.6679, 45.41565],
    },
  ],

  buildings: [],
  paths: [],
  lawns: [],
};
