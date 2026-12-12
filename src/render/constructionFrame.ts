import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL } from '../config';
import { generateConstruction } from '../buildings/kitGenerator';
import { Kit, col } from '../buildings/kit';
import { T } from '../buildings/atlas';
import { addBuildingClipAttribute } from './buildingClip';

/** Grade fittings stay level. The structural core grows one concrete floor at a time. */
export function constructionFrame(widthCells: number, depthCells: number, height: number, seed: number, coarse = false) {
  const scaffold = generateConstruction(widthCells, depthCells, height, seed, coarse);
  const count = scaffold.getAttribute('position').count;
  scaffold.setAttribute('buildClipY', new THREE.BufferAttribute(new Float32Array(count).fill(-1), 1));

  const width = Math.min(9, widthCells * CELL * .44);
  const depth = Math.min(8, depthCells * CELL * .42);
  const floors = Math.max(1, Math.ceil(height / 3.4 - 1e-6));
  const kit = new Kit();
  const concrete = col(0x969a96);
  for (let floor = 1; floor <= floors; floor++) {
    const y = floor * height / floors;
    kit.slab(-width / 2, -depth / 2, width / 2, depth / 2, y, T.CONCRETE, concrete);
  }
  const plates = kit.build();
  addBuildingClipAttribute(plates);
  const geometry = mergeGeometries([scaffold, plates]);
  scaffold.dispose();
  plates.dispose();
  if (!geometry) throw new Error('Construction geometry formats must match');
  return geometry;
}
