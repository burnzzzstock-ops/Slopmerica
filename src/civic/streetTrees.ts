import * as THREE from 'three';
import { makeBranchTreeModel, makeTreeModel } from '../world/foliage';
import { applyAtmosphere } from '../world/seasons';
import { litByLamps, TREE_LAMP } from '../world/nightLights';

const forms: Record<string, { kind: 'decid' | 'oak'; variant: number; leaves: number }> = {
  'tree-maple-street': { kind: 'decid', variant: 1, leaves: 0x92a66d },
  'tree-american-elm': { kind: 'decid', variant: 0, leaves: 0x8ba16a },
  'tree-flowering-ornamental': { kind: 'decid', variant: 2, leaves: 0xa8af81 },
  'tree-live-oak': { kind: 'oak', variant: 0, leaves: 0x819371 },
};

export function civicLeafMaterial(atlas: THREE.Texture) {
  const mat = new THREE.MeshStandardMaterial({
    map: atlas, vertexColors: true, side: THREE.DoubleSide, alphaTest: .42,
    roughness: .91, metalness: 0, envMapIntensity: .38, alphaToCoverage: true,
  });
  mat.name = 'civic-foliage';
  // Bent spray normals face out of the whole crown, including on the back of a leaf.
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute float canopy; varying float civicCanopy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ncivicCanopy = canopy;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float civicCanopy;')
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', 'normal *= mix(faceDirection, 1.0, step(.5, civicCanopy));'));
  };
  applyAtmosphere(mat);
  litByLamps(mat, { name: 'uTreeLamp', u: TREE_LAMP });
  return mat;
}

export function streetTree(id: string, dims: number[], near: boolean) {
  const form = forms[id];
  if (!form) return;
  const geo = near ? makeBranchTreeModel(form.kind, form.variant, true) : makeTreeModel(form.kind, form.variant);
  geo.computeBoundingBox();
  const box = geo.boundingBox!, span = box.getSize(new THREE.Vector3());
  // Keep the existing planting point, sidewalk clearance and crown envelope. The root begins below the grate.
  geo.scale(dims[0] / span.x, dims[1] / box.max.y, dims[2] / span.z);
  const color = geo.getAttribute('color'), leaves = geo.getAttribute('canopy'), tint = new THREE.Color(form.leaves);
  for (let i = 0; i < color.count; i++) {
    if (leaves.getX(i) < .5) continue;
    color.setXYZ(i, color.getX(i) * tint.r, color.getY(i) * tint.g, color.getZ(i) * tint.b);
  }
  geo.computeBoundingSphere();
  return geo;
}
