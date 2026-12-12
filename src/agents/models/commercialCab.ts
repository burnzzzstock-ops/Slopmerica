import { beamG, type CarBuild } from './vehicleBody';
import { addTouringBumper, addTouringGrille } from './vehicleCoachwork';
import { boxG, cylG, discG, endQuadG, lerp, loftG, ModelBuilder, quadG, sideQuadG, type Part, type V3, ZONE } from './vehicleKit';

/** Pick the outer tyre of a dual set by its actual hub so these inserts roll and steer with it. */
function steelWheelFaces(mb: ModelBuilder, b: CarBuild): void {
  const outer = new Map<string, Part>();
  for(const part of mb.parts) {
    if(part.zone !== ZONE.TYRE || !part.wheel) continue;
    const key = `${Math.sign(part.hub[0])}:${part.hub[2]}`, current=outer.get(key);
    if (!current || Math.abs(part.hub[0]) > Math.abs(current.hub[0])) outer.set(key,part);
  }
  const spec=b.plan.wheels, rim=spec.r*spec.rim;
  for(const part of outer.values()) {
    const [x,y,z]=part.hub, side=Math.sign(x), face=x+side*(spec.tw*.5+.002);
    const add=(g:ReturnType<typeof discG>, tint:number, zone:number) => mb.add(g,tint,zone,0,part.wheel,part.hub);
    add(cylG(rim*1.06,rim*1.06,.028,16,'x',face,y,z),0xadb4b4,ZONE.CAST_ALLOY);
    add(discG(rim*.94,16,face+side*.016,y,z,side),0x849092,ZONE.PANEL);
    add(cylG(rim*.39,rim*.40,.057,10,'x',face+side*.034,y,z),0xbfc5c1,ZONE.CAST_ALLOY);
    for(let i=0;i<6;i++) {
      const angle=i*Math.PI/3, h=Math.cos(angle), v=Math.sin(angle);
      add(discG(rim*.105,6,face+side*.019,y+h*rim*.71,z+v*rim*.71,side),0x333b3d,ZONE.PLASTIC);
    }
  }
}

/** The sleeper roof fairing rounds into the trailer's shoulder on both axes. */
export function tractorFairing(mb: ModelBuilder): void {
  const rings:V3[][]=[];
  for(const [z,width,edge,crown] of [[2.57,1.10,3.76,3.95],[2.90,1.10,3.76,3.94],
    [3.37,1.065,3.66,3.84],[3.87,1.03,3.46,3.65],[4.41,1.015,3.30,3.43],[4.93,.99,3.18,3.26]]) {
    rings.push([[width-.04,3.15,z],[width,edge-.09,z],[width-.055,edge,z],[width*.69,crown-.035,z],
      [0,crown,z],[-width*.69,crown-.035,z],[-width+.055,edge,z],[-width,edge-.09,z],[-width+.04,3.15,z]]);
  }
  mb.body(loftG(rings,{closeFirst:true,closeLast:true,crease:.62}));
}

/** Highway tractor and delivery cab trim at pavement distance, in the existing body batch. */
export function commercialCab(mb: ModelBuilder, b: CarBuild): void {
  const p = b.plan, cab = p.cab, nose = p.zNose ?? b.L * .5, width = b.hw(nose);
  const tractor = p.zTail !== undefined;
  steelWheelFaces(mb,b);
  const low = b.under(nose) + .02, grilleWidth = width * (tractor ? .62 : .72);
  // The folded perimeter returns over the radiator. Recessed, individual bright vanes
  // catch a band of sun even when the radiator behind them is in shadow.
  const gy0 = low + .247, gy1 = b.top(nose) - .015;
  mb.add(endQuadG(nose + .032, -grilleWidth - .032, grilleWidth + .032, gy0, gy1), 0x727e81, ZONE.CAST_ALLOY);
  addTouringGrille(mb, grilleWidth, gy0 + .026, gy1 - .027, nose + .036);
  addTouringBumper(mb, width * 1.015, low -.035, nose+.11, 1, true);
  mb.add(boxG(.30,.13,.018,0,low+.07,nose+.17),0xb5aa84,ZONE.PANEL);
  for (const sign of [-1,1]) mb.add(endQuadG(nose+.14, sign*.60-.068, sign*.60+.068, low+.065,low+.115),0x333a3d,ZONE.PLASTIC);

  const sillY = b.top(cab.ws0), lower = cab.beltHW*.95, upper = cab.roofHW*.96;
  const point = (u:number,v:number,offset:number): V3 => {
    const x=2*u-1, crown=1-x*x;
    return [x*lerp(lower,upper,v), lerp(sillY+.013,cab.y1-.017,v)+crown*.015,
      lerp(cab.ws0+.03,cab.ws1+.048,v)+crown*lerp(.145,.09,v)+offset];
  };
  // One continuous curved windscreen. Preserve the full-pane UVs for the seatbacks and dash.
  const pane = (u0:number,u1:number,v0:number,v1:number,d:number,colour:number,zone:number,paint=0) => {
    mb.add(quadG(point(u0,v0,d),point(u1,v0,d),point(u1,v1,d),point(u0,v1,d),[u0,v0,u1,v0,u1,v1,u0,v1]),colour,zone,paint);
  };
  for(let i=0;i<8;i++){
    const a=i/8,c=(i+1)/8;
    pane(a,c,0,1,0,0x303739,ZONE.PLASTIC);
    pane(lerp(.024,.976,a),lerp(.024,.976,c),.035,.953,.011,0x6b8180,ZONE.GLASS,1);
    pane(a,c,.965,1,.012,0x485451,ZONE.PANEL);
  }
  for(const root of [.08,.54]) {
    const park=point(root,.074,.025), elbow=point(root+.084,.155,.033);
    mb.add(beamG(park,elbow,.022,.02),0x34393b,ZONE.PLASTIC);
    mb.add(beamG(point(root+.025,.145,.032),point(root+.33,.195,.033),.027,.021),0x222729,ZONE.PLASTIC);
  }
  // The crown of the hood is pressed in one piece. Each raised return narrows
  // towards the nose and catches light as the truck changes direction.
  for(const side of [-1,1]) {
    const hoodPoints:[number,number][]=[[cab.ws0+.06,.66],[lerp(cab.ws0,nose,.58),.51],[nose-.09,.43]];
    for(let i=1;i<hoodPoints.length;i++) {
      const [za,xa]=hoodPoints[i-1],[zc,xc]=hoodPoints[i];
      const a:V3=[side*xa,b.top(za)+.014,za], c:V3=[side*xc,b.top(zc)+.014,zc];
      const d:V3=[side*(xc+.035),b.top(zc)+.003,zc], e:V3=[side*(xa+.045),b.top(za)+.003,za];
      mb.body(side>0 ? quadG(a,c,d,e) : quadG(e,d,c,a));
    }
  }
  for(const x of [-.86,-.29,0,.29,.86]) {
    const y=cab.y1+.062, z=cab.ws1+.02, sx=x*cab.roofHW;
    mb.add(boxG(.105,.044,.15,sx,y-.02,z-.05),0x586366,ZONE.PANEL);
    mb.add(boxG(.081,.04,.08,sx,y+.012,z-.014),0xca772a,ZONE.MARKER);
  }
  for(const sign of [-1,1]) {
    const z=(cab.ws1+cab.rf1)*.5;
    for(const dy of [.0,.19]) {
      const x=sign*(b.hw(z)+.045), y=p.ride+.03+dy;
      mb.add(boxG(.21,.042,.65,x,y,z),0x687377,ZONE.CAST_ALLOY);
      mb.add(sideQuadG(x+sign*.109,y-.012,y+.009,z-.30,z+.30),0xa9b3ad,ZONE.PANEL);
    }
  }
}

/** Extruded rub rails and alternating conspicuity markings beside the trailer floor. */
export function dryVanRails(mb: ModelBuilder, halfWidth: number, rear: number, front: number): void {
  const mid=(rear+front)*.5;
  for(const side of [-1,1]) {
    for(const y of [1.16,3.93]) mb.add(boxG(.038,.073,front-rear,side*(halfWidth+.014),y,mid),0x798387,ZONE.CAST_ALLOY);
    let i=0;
    for(let z=rear+.24;z<front-.5;z+=.68, i++) {
      mb.add(sideQuadG(side*(halfWidth+.036),1.14,1.185,z,z+.43),i%2?0xb54b3a:0xc8c9bc,ZONE.PANEL);
    }
  }
}
