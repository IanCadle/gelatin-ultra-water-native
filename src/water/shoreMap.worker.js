import { islandHeight } from '../scene/islandHeight.js';
import { coveRocks, covePiles } from '../scene/cove.js';
import { bakeShoreMapCpu, rockDome } from './shoreMap.js';
import { bakeContactTile } from './CoastalMemory.js';

self.onmessage = ({ data: { extent, size, rock } }) => {
  const map = bakeShoreMapCpu(islandHeight, extent, size, rockDome(rock));
  map.contact = bakeContactTile(islandHeight, [...coveRocks, ...covePiles], map);
  self.postMessage(map, [
    map.data.buffer, map.travelData.buffer, map.surfData.buffer,
    map.contact.data.buffer, map.contact.obstacles.buffer,
  ]);
};
