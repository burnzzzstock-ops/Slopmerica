// The same zoned-shop entrance connects a level and a raised pad, from either side of the road.
import assert from 'node:assert/strict';
import { makeRig } from './lib/roadrig.mjs';

const rig = await makeRig({ roads: { nodes: [], segs: [], next: [1,1,1] } });
try {
  const { net, MATH, ROAD_TYPES, server } = rig;
  const { shopFrontage, shopWalkGeometry } = await server.ssrLoadModule('/src/buildings/shopFrontage.ts');
  const { WALK_TOP } = await server.ssrLoadModule('/src/roads/roadSection.ts');
  const a = net.snap(-50,0), b = net.snap(50,0);
  net.build(a,b,MATH.lineCubic(a,b),'stroad4');
  const road = [...net.segs.values()][0]; road.hs.fill(10);
  for (const side of [-1,1]) {
    const site = { x:0, z:side*(ROAD_TYPES.stroad4.width/2+8+.40), y:10+WALK_TOP-.108,
      yaw: side < 0 ? 0 : Math.PI, hw:8, hd:8, seg:road.id, model:{shopDoor:{x:0,z:0}} };
    const level = shopFrontage(net, site);
    assert.equal(level.length,1);
    const raised = shopFrontage(net,{...site,y:site.y+.43});
    assert.equal(raised.length,3);
    const ramp = raised[1].matrix.elements;
    assert.ok(raised[1].rail);
    assert.ok(Math.abs(ramp[1])/Math.hypot(ramp[0],ramp[2]) < .085);
    assert.ok(raised.every(p=>p.matrix.determinant()>0));
    assert.equal(shopFrontage(net,{...site,model:{}}).length,0);
    assert.equal(shopFrontage(net,{...site,y:site.y+3}).length,0);
  }
  for (const rail of [false,true]) {
    const geometry=shopWalkGeometry(rail);
    assert.ok(geometry.attributes.position.count>0 && geometry.attributes.position.array.every(Number.isFinite));
    geometry.dispose();
  }
  console.log('OK flat and sloped shop entrances on both sides, clear forecourts only, and no over-steep flight');
} finally {
  await rig.server.close();
}
