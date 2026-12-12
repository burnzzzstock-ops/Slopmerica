// On High and Ultra the same vehicle program carries these details through
// the normal LOD transitions. The marks stay on the panel as the body rolls.
export const STREET_GLASS = /* glsl */ `
if (zn >= 1.0 && zn < 2.0) {
  vec3 eye = normalize(cameraPosition - vVehWorld);
  vec3 localEye = normalize(vCabToEye);
  vec3 n = normalize(vVehWorldNormal);
  float facing = clamp(dot(n, eye), 0., 1.);
  float front = step(.36, vLocalN.z);
  float privacy = max(step(.24, vTint.a) * (1. - step(.48, vTint.a)), step(.36, -vLocalN.z));
  // The band of ceramic frit curves into the corners of the windscreen.
  vec2 uv = vVehUv;
  vec2 edge = min(uv, 1. - uv);
  float rim = min(edge.x, edge.y) - .04 * pow(1. - 2. * max(edge.x, edge.y), 4.);
  float clear = smoothstep(.014, .040, rim);
  float brow = smoothstep(.70, .96, uv.y);
  vec3 curved = normalize(n + vec3(n.z, 0., -n.x) * (uv.x - .5) * front * .19);
  vec3 sky = reflectedHemisphere(reflect(-eye, curved));
  float reflection = .071 + .57 * pow(1. - facing, 4.);
  vec3 cabin = uGlassHor * vec3(.061, .084, .087) * (1. - .54 * privacy);
  if (front > .5) {
    // Shift seat silhouettes behind the surface at oblique angles.
    vec2 q = uv - vec2(localEye.x * .24, localEye.y * .29);
    float sx = abs(abs(q.x - .5) - .218);
    vec2 headCorner = max(vec2(sx - .044, abs(q.y - .568)*.64 - .027), 0.);
    float headrest = 1. - smoothstep(.025, .039, length(headCorner));
    float posts = (1. - smoothstep(.004, .011, abs(sx - .039)))
      * smoothstep(.38, .43, q.y) * (1. - smoothstep(.50, .53, q.y));
    vec2 bolster = max(vec2(sx - .074, (q.y - .327) * .64), 0.);
    float back = 1. - smoothstep(.062, .078, length(bolster));
    float dash = 1. - smoothstep(.12, .18, q.y);
    cabin *= 1. - .67 * max(max(headrest, posts), max(back, dash));
    // Dark rear corners and the trim at the base of the glass.
    cabin *= .59 + .41 * smoothstep(.0, .21, edge.x);
  }
  // A small term from the physical shader keeps the glint of a road light.
  // Its full-strength reflection previously obscured the seats at dusk.
  vec3 pane = mix(cabin, sky, reflection) + min(outgoingLight, vec3(1.2)) * .105;
  pane *= mix(vec3(1.), vec3(.41,.58,.62), .74 * brow);
  outgoingLight = mix(.013 * uGlassHor, pane, clear);
}
`;

// Only the dry cargo box and refrigerated box in vehicleCommercial.ts have
// painted sheet metal behind the tractor. UVs span one whole face of the box.
export const TRAILER_FINISH = /* glsl */ `
if (lenScale > 15.5 && vLocal.z < 2.4) {
  vec2 q = vVehUv;
  vec2 edge = min(q, 1. - q);
  float aa = clamp(pixM * .39, .002, .065);
  vec3 metal = vec3(.34,.385,.402);
  vec3 rubber = vec3(.014,.019,.022);
  float hardware = 0.;
  if (vLocalN.z < -.9) {
    float x = abs(q.x - .5) * 2.44;
    float y = q.y * 2.85;
    float frame = min(edge.x * 2.44, edge.y * 2.85);
    float gasket = 1. - smoothstep(.010, .021 + aa, min(x, abs(frame - .090)));
    float rim = 1. - smoothstep(.066, .082 + aa, frame);
    float dirtBand = 1. - smoothstep(.1, .68, y);
    base *= .95 - dirtBand * .27 - .14 * (1. - smoothstep(0.,.18,frame));
    base = mix(base, rubber, gasket);
    // Hinges are set in from the top and bottom edges of both leaves.
    float hingeY = abs(fract((y-.226)/.8 + .5) - .5) * .8;
    float strap = (1. - smoothstep(.028, .041 + aa, hingeY)) * smoothstep(.90,.93+aa,x);
    float offset = x < .495 ? x - .228 : x - .764;
    float rod = abs(offset);
    float latch = (1. - smoothstep(.026, .04+aa, abs(y - .76))) *
      (1. - smoothstep(.111, .137+aa, abs(x - .382)));
    float clip = (1. - smoothstep(.026,.046+aa, abs(fract((y-.18)/1.23 + .5) - .5) * 1.23))
      * (1. - smoothstep(.041,.057+aa, rod));
    float bar = 1. - smoothstep(.014, .023+aa, rod);
    float shadow = (1. - smoothstep(.018, .043 + aa, rod)) * .62;
    hardware = max(max(rim, strap), max(latch, max(bar,clip)));
    float shine = bar * (1. - smoothstep(.002,.011+aa,abs(offset+.007))) +
      strap * smoothstep(.019,.028,hingeY);
    metal *= .62 + .48 * strap + shine * 1.88 + .66 * clip;
    base = mix(base * (1. - shadow), metal, hardware);
    // Red clearance lamps and alternating reflective tape along the bottom.
    float markerX = min(abs(x-1.10), min(x, abs(x-.165)));
    float marker = (1. - smoothstep(.028,.049+aa,markerX)) *
      (1. - smoothstep(.017,.032+aa,abs(y-2.801)));
    float tape = (1. - smoothstep(.028,.04+aa,abs(y-.049))) * (1. - smoothstep(1.05,1.10,x));
    base = mix(base, mix(vec3(.70), vec3(.53,.024,.012), step(.5,fract(x*1.84))), tape);
    lampEmit += vec3(1.,.036,.014) * marker * (.042 + 1.53 * smoothstep(.25,.60,uVehicleNight));
  } else if (vLocalN.y > .9 || abs(vLocalN.x) > .9) {
    bool roof = vLocalN.y > .9;
    float along = roof ? q.y : q.x;
    float across = roof ? edge.x * 2.44 : edge.y * 2.85;
    float panel = abs(fract(along * 11.) - .5);
    float rib = smoothstep(.478-aa, .499, panel) * (1. - smoothstep(.18,.57,pixM));
    float rail = 1. - smoothstep(.043,.069+aa,across);
    base *= (roof ? .84 : .95) - (.25 * rib + .24 * (1. - smoothstep(.06,.16,across)));
    hardware = max(rail, rib * .24);
    base = mix(base, metal, hardware);
  }
  vMetal = mix(.045, .22, hardware);
  vRough = mix(.56,.34,hardware);
  vGloss = .17;
}
`;
