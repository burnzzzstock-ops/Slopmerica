import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const server = await createServer({ root: process.env.SOURCE_ROOT || process.cwd(), configFile: false,
  cacheDir: resolve('shots/tmp/vite/cascade-reflection-' + process.pid),
  server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
try {
  const { CascadeShadows } = await server.ssrLoadModule('/src/render/cascadeShadows.ts');
  const { QUALITY } = await server.ssrLoadModule('/src/config.ts');
  const THREE = await import('three');
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .5, 20000);
  camera.position.set(20, 8, 12); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(3, 10, 5); scene.add(sun, sun.target);
  const shadows = new CascadeShadows(scene, camera, sun, QUALITY.high);
  const renderer = { shadowMap: { autoUpdate: true } };
  scene.onBeforeRender(renderer, scene, camera);
  const material = new THREE.MeshStandardMaterial();
  shadows.bindMaterial(material);
  const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
  material.onBeforeCompile(shader, renderer);
  assert.ok(shader.fragmentShader.includes('float linearDepth = -(uCSMViewToShadow'), 'Reflection shader must select the main shadow view depth');
  const mainView = camera.matrixWorldInverse.clone();
  const reflection = camera.clone();
  reflection.position.y = -camera.position.y;
  reflection.lookAt(0, 0, 0); reflection.updateMatrixWorld();
  renderer.shadowMap.autoUpdate = false;
  scene.onBeforeRender(renderer, scene, reflection);
  for (const point of [new THREE.Vector3(), new THREE.Vector3(20, 3, -400), new THREE.Vector3(-10, 20, -6000)]) {
    const actual = point.clone().applyMatrix4(reflection.matrixWorldInverse).applyMatrix4(shader.uniforms.uCSMViewToShadow.value);
    assert.ok(actual.distanceTo(point.clone().applyMatrix4(mainView)) < 1e-8);
  }
  assert.ok(shadows.shadowView.equals(mainView));
  renderer.shadowMap.autoUpdate = true;
  scene.onBeforeRender(renderer, scene, camera);
  assert.ok(shader.uniforms.uCSMViewToShadow.value.equals(new THREE.Matrix4()));
  // Reproduce five seconds of a stationary Low camera. Simulate completion
  // of each shadow pass so the next frame sees the same flags as WebGL.
  const { STEP_SECONDS } = await server.ssrLoadModule('/src/core/time.ts');
  shadows.setQuality(QUALITY.low);
  const lights = shadows.csm.lights;
  for (const light of lights) light.shadow.map = new THREE.WebGLRenderTarget(1, 1);
  const submit = (time, quietNext = false) => {
    const old = lights.map(light => light.matrixWorld.clone());
    shadows.prepareFrame(time, quietNext ? 1 / 60 : 0);
    scene.onBeforeRender(renderer, scene, camera);
    return lights.map((light, index) => {
      const draw = light.shadow.needsUpdate;
      if (!draw) assert.ok(light.matrixWorld.equals(old[index]), 'Cached light moved away from its depth map');
      light.shadow.needsUpdate = false;
      return Number(draw);
    });
  };
  for (const start of [0, 1, 5]) {
    camera.position.z += .01; camera.updateMatrixWorld();
    assert.deepEqual(submit(start), [1, 1]);
    const last = [0, 0], counts = [0, 0];
    let owed = 0, time = start;
    // One extra quiet frame lets the last scheduled near pass finish.
    for (let i = 1; i <= 301; i++) {
      time += 1 / 60; owed += 1 / 60;
      const stepped = owed >= STEP_SECONDS - 1e-9;
      if (stepped) owed -= STEP_SECONDS;
      const draws = submit(time, stepped);
      assert.ok(draws[0] + draws[1] <= (stepped ? 0 : 1), 'Low shadow work piled up on a busy frame');
      draws.forEach((draw, index) => {
        if (!draw) return;
        assert.ok(i - last[index] <= (index ? 5 : 3), 'Shadow update delayed by more than one frame');
        last[index] = i; counts[index]++;
      });
    }
    assert.deepEqual(counts, [150, 75]);
  }
  for (const light of lights) light.shadow.dispose();
  material.dispose(); shadows.csm.remove();
  console.log('PASS reflected points use the retained main shadow view and return to exact identity for the main camera');
} finally { await server.close(); }
