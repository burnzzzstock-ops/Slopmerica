// Street-only SUV program. Rays are expressed in the moving car's frame in metres.
export const CABIN_GLASS = /* glsl */ `
float cushion(vec3 eye, vec3 ray, vec3 center, vec3 size) {
  vec3 p = (eye-center)/size, d = ray/size;
  float t = max(0.0, -dot(p,d)/dot(d,d));
  vec3 nearest = p+t*d;
  vec3 squared = nearest*nearest;
  return 1.0-smoothstep(.87,1.07,dot(squared,squared));
}
vec3 cabinThroughGlass(vec3 eye, vec3 ray, float privacy) {
  // A transmitted ray that exits through the opposite side window picks up daylight.
  float side = ray.x > 0.0 ? 1.0 : -1.0;
  float travel = (side*.875-eye.x)/(side*max(abs(ray.x),.001));
  vec3 exitPoint = eye + ray*max(travel,0.0);
  float opening = smoothstep(1.03,1.24,exitPoint.y) * (1.0-smoothstep(1.48,1.67,exitPoint.y))
    * smoothstep(-2.15,-1.85,exitPoint.z) * (1.0-smoothstep(.28,.72,exitPoint.z));
  float windowLight = .064 + .087*opening + .035*smoothstep(-.05,.28,ray.y);
  vec3 cabin = uGlassHor * vec3(.63,.77,.72) * windowLight;
  float upholstery = 0.0;
  for (int i=0; i<2; i++) {
    float x = i==0 ? -.44 : .44;
    upholstery = max(upholstery,cushion(eye,ray,vec3(x,1.035,-.21),vec3(.219,.285,.093)));
    upholstery = max(upholstery,cushion(eye,ray,vec3(x,1.397,-.255),vec3(.118,.067,.063)));
    upholstery = max(upholstery,cushion(eye,ray,vec3(x,1.325,-1.28),vec3(.112,.060,.061))*.65);
  }
  upholstery = max(upholstery,cushion(eye,ray,vec3(0.,1.02,-1.23),vec3(.71,.25,.110))*.70);
  float dashboard = cushion(eye,ray,vec3(0.,1.03,.62),vec3(.84,.115,.235));
  cabin = mix(cabin,uGlassHor*vec3(.035,.040,.040),upholstery*.68);
  float denominator = ray.z + .30*ray.y;
  if(abs(denominator)>.01){
    float t = (.26-eye.z-.30*(eye.y-1.155))/denominator;
    vec3 hit = eye+t*ray;
    float rim = (1.-smoothstep(.012,.021,abs(length(vec2(hit.x-.42,(hit.y-1.155)*1.12))-.143))) * step(0.,t);
    cabin = mix(cabin,uGlassHor*.027,rim*.72);
  }
  cabin = mix(cabin,uGlassHor*vec3(.028,.034,.034),dashboard*.76);
  return cabin * mix(1.0,.46,privacy);
}
vec3 reflectedHemisphere(vec3 worldRay) {
  vec3 sky = mix(uGlassHor,uGlassTop,smoothstep(.02,.81,worldRay.y));
  vec3 ground = uGlassHor * vec3(.115,.124,.119);
  return mix(ground,sky,smoothstep(-.07,.17,worldRay.y));
}
`;

export const TOURING_FINISH = /* glsl */ `
  vec3 eye = normalize(cameraPosition-vVehWorld), normalW = normalize(vVehWorldNormal);
  vec3 reflected = reflectedHemisphere(reflect(-eye,normalW));
  float edge = 1.0-clamp(dot(normalW,eye),0.0,1.0);
  if (zn >= 1.0 && zn < 2.0) {
    float privacy = step(.24,vTint.a) * (1.0-step(.48,vTint.a));
    float fresnel = .065 + .77*pow(edge,4.0);
    vec3 inside = cabinThroughGlass(vLocal, -normalize(vCabToEye), privacy);
    vec2 border = min(vVehUv,1.-vVehUv);
    float clear = smoothstep(.006,.018,min(border.x,border.y));
    outgoingLight = mix(mix(uGlassHor*.014,inside,clear),reflected,fresnel) + outgoingLight*.12;
  } else if (zn < 1.0 && vTint.a > .6) {
    float enamel = (.038 + .34*pow(edge,4.0)) * vGloss;
    outgoingLight = mix(outgoingLight,reflected,enamel);
  }
`;
