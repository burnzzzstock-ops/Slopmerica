// The same zoned-shop entrance connects a level and a raised pad, from either side of the road.
import assert from 'node:assert/strict';
import { makeRig } from './lib/roadrig.mjs';

const rig = await makeRig({ roads: { nodes: [], segs: [], next: [1,1,1] } });
try {
  const { net, MATH, ROAD_TYPES, server } = rig;
  const { shopFrontage, shopWalkGeometry } = await server.ssrLoadModule('/src/buildings/shopFrontage.ts');
  const { WALK_TOP } = await server.ssrLoadModule('/src/roads/roadSection.ts');
  const { terrace, terraceGeometry, clearShopFloor } = await server.ssrLoadModule('/src/buildings/terrace.ts');
  const { Terrain } = await server.ssrLoadModule('/src/world/terrain.ts');
  net.terrain.forEachIn = Terrain.prototype.forEachIn;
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
    const tower = {...site,hw:16,y:13.35};
    const deck = tower.y+.06;
    const raisedTower = terrace(net,tower,deck);
    assert.ok(raisedTower?.cuts.size > 0);
    const { panels, cuts } = raisedTower;
    const footings = clearShopFloor(net,tower,new Map(cuts));
    assert.ok(footings.size > cuts.size);
    for (const [id,h] of cuts) assert.equal(footings.get(id),h);
    assert.ok(panels.every(p => p.matrix.determinant() > 0));
    const stair = panels.find(p=>p.part==='steps');
    const m = stair.matrix.elements;
    assert.ok(Math.abs(m[13]+m[5]*.17*stair.size-deck)<1e-6,'upper landing meets shop');
    assert.ok(Math.abs(m[13]-10-WALK_TOP)<.03,'first riser sits on the pavement');
    assert.ok(.4+ROAD_TYPES.stroad4.sidewalk-Math.hypot(m[8],m[10])>=.97,'continuous walk beside stairs');
    for (const { part, size } of panels.filter(p => p.part !== 'paving')) {
      const detailed = terraceGeometry(part,size,false);
      const far = terraceGeometry(part,size,true);
      assert.ok(detailed.attributes.position.array.every(Number.isFinite));
      assert.ok(far.attributes.position.count < detailed.attributes.position.count);
      detailed.dispose();
      far.dispose();
    }
    assert.equal(terrace(net,tower,10),undefined);
    assert.equal(terrace(net,tower,16),undefined);
    assert.equal(terrace(net,{...tower,seg:-1},deck),undefined);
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
