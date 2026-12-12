import { createServer } from 'vite';

const server = await createServer({ root: process.cwd(), cacheDir: 'shots/tmp/vite/construction-' + process.pid, configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
let failures = 0;
function check(name, pass) {
  console.log(pass ? 'OK' : 'FAIL', name);
  if (!pass) failures++;
}
try {
  const [THREE, { BuildingClip, constructionHeight }, { constructionFrame }, site] = await Promise.all([
    server.ssrLoadModule('three'),
    server.ssrLoadModule('/src/render/buildingClip.ts'),
    server.ssrLoadModule('/src/render/constructionFrame.ts'),
    server.ssrLoadModule('/src/buildings/worksite.ts'),
  ]);
  const clip = new BuildingClip(4);
  clip.set(1, 4.25);
  clip.set(1000, 38.125);
  check('table growth retains existing handles and new height', clip.get(1) === 4.25 && clip.get(1000) === 38.125);
  check('unused handles remain fully open', !clip.active(0) && !clip.active(500));
  clip.set(1, null);
  check('a reused handle starts unclipped', !clip.active(1));
  for (const height of [4, 10.2, 17, 63.7, 111.70677, 192]) {
    const values = Array.from({ length: 1001 }, (_, i) => constructionHeight(height, i / 1000));
    check(`floor reveal is bounded and monotonic at ${height} m`, values.every((value, i) => value >= .2 && value <= height + 1e-6 && (!i || value >= values[i - 1])) && Math.abs(values.at(-1) - height) < 1e-6);
  }
  check('a floor holds its height before the next rise', constructionHeight(17, .24) === constructionHeight(17, .29));

  const material = new THREE.MeshStandardMaterial();
  let chained = 0;
  material.onBeforeCompile = shader => { chained++; shader.uniforms.existingWear = { value: .18 }; };
  clip.bind(material);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  material.onBeforeCompile(shader, {});
  check('clipping preserves prior material hooks and uniforms', chained === 1 && shader.uniforms.existingWear.value === .18);
  const first = shader.uniforms.tBuildingClip.value;
  const secondClip = new BuildingClip(8);
  secondClip.bind(material);
  secondClip.activate();
  check('shared material selects the active batch table', shader.uniforms.tBuildingClip.value !== first);
  clip.activate();
  check('shared material can restore the previous batch', shader.uniforms.tBuildingClip.value === first);

  const frame = constructionFrame(2, 3, 17, 123);
  const position = frame.getAttribute('position');
  const heights = frame.getAttribute('buildClipY');
  let plates = 0, steel = 0;
  for (let i = 0; i < position.count; i++) {
    if (heights.getX(i) < 0) steel++;
    else if (Math.abs(heights.getX(i) - position.getY(i)) < 1e-6) plates++;
  }
  check('ground scaffold stays fixed while five core floor plates reveal', steel > 0 && plates === 5 * 4 && steel + plates === position.count);
  check('construction geometry is finite and indexed', !!frame.index && Object.values(frame.attributes).every(a => Array.from(a.array).every(Number.isFinite)));
  const farFrame = constructionFrame(2, 3, 17, 123, true);
  const farHeights = [...farFrame.getAttribute('buildClipY').array].filter(y => y >= 0);
  check('distant structure keeps every clipped floor at its exact height',
    farHeights.join() === [...heights.array].filter(y => y >= 0).join() && farFrame.index.count < frame.index.count/3);
  farFrame.dispose();
  frame.dispose();
  for (const size of [1, 2, 3]) {
    const ground = site.generateConstruction(size, size, 100, 33);
    ground.computeBoundingBox();
    const b = ground.boundingBox;
    check(size+'-cell ground rig stays on the cleared lot and below two scaffold lifts',
      b.min.x >= -4*size && b.max.x <= 4*size && b.min.z >= -4*size && b.max.z <= 4*size && b.max.y < 5.6);
    ground.dispose();
  }
  for (const luffing of [false,true]) {
    const near = site.liftingDeck(11, luffing, false), far = site.liftingDeck(11, luffing, true);
    near.computeBoundingBox(); far.computeBoundingBox();
    check((luffing ? 'luffing' : 'hammerhead')+' keeps a seated mast and compact jib at both LODs',
      [near,far].every(g=>g.boundingBox.min.y < 0 && g.boundingBox.max.y > 7 && g.boundingBox.max.y < 16 &&
        g.boundingBox.max.x > 10 && g.boundingBox.max.x < 12));
    check('far rig is below a quarter of the close geometry', far.index.count < near.index.count/4);
    near.dispose(); far.dispose();
  }
  const floorNear = site.formingFloor(false), floorFar = site.formingFloor(true);
  check('forming floor has a cheaper distant outline', floorFar.index.count < floorNear.index.count/4);
  floorNear.dispose(); floorFar.dispose();
  // An offset five-metre crown supports the crane. Its thin antenna cannot carry the crane any higher.
  const pedestal = new THREE.BoxGeometry(6,10,5).translate(2,5,-3);
  const antenna = new THREE.BoxGeometry(.14,4,.14).translate(1,12,-2);
  const {mergeGeometries}=await server.ssrLoadModule('three/addons/utils/BufferGeometryUtils.js');
  const building=mergeGeometries([pedestal,antenna]), low=site.workingFloor(building,3.25), high=site.workingFloor(building,14);
  check('working deck fits a cut wall and matches its actual offset in both axes',
    low.x === 2 && low.z === -3 && low.y === 3.25 && low.width === 6 && low.depth === 5);
  check('roof settles beneath its antenna', high.y === 10 && high.width === 6 && high.depth === 5);
  pedestal.dispose(); antenna.dispose(); building.dispose();
} finally {
  await server.close();
}
process.exitCode = failures ? 1 : 0;
