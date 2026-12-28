import * as THREE from "three";
import { CELLS, type Mesh, type TileData } from "./tile";
import type { Look } from "./look";
import type { City } from "./world";

export interface TileMeshes { group: THREE.Group; cells: { mesh: THREE.Mesh; x: number; z: number; mid: boolean }[] }
type Mats = { wall: THREE.ShaderMaterial; road: THREE.ShaderMaterial; poly: THREE.ShaderMaterial; deck: THREE.MeshLambertMaterial; lamp: THREE.PointsMaterial };
let mats: Mats | null = null, matsFor: Look | null = null;
const c3 = (h: number) => new THREE.Color(h);

function materials(l: Look): Mats {
  if (mats && matsFor === l) return mats; matsFor = l;
  const fog = { uFog: { value: c3(l.fog) }, uFar: { value: l.fogFar } };
  const fogFn = `uniform vec3 uFog; uniform float uFar; vec3 fogged(vec3 c,float d){ float f=clamp(d/uFar,0.,1.); return mix(c,uFog,f*f*(3.-2.*f)); }\n`;
  const out = `gl_FragColor=vec4(fogged(c,vD),1.);\n#include <colorspace_fragment>\n`;
  const wall = new THREE.ShaderMaterial({
    uniforms: { ...fog, uWall: { value: new THREE.Vector3(...l.wall) }, uLit: { value: l.lit }, uSun: { value: c3(l.sun).multiplyScalar(l.sunPower * .4) }, uDir: { value: new THREE.Vector3(...l.sunAt).normalize() } },
    vertexShader: `attribute vec4 wpos; attribute vec4 wnrm; varying vec3 vP; flat varying vec3 vN; flat varying float vSeed; flat varying float vH; varying float vD;
      void main(){ vec3 p=wpos.xyz*.25; vP=p; vH=wpos.w*.25; vN=wnrm.xyz; vSeed=floor(wnrm.w*127.+.5); vec4 m=modelViewMatrix*vec4(p,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: fogFn + `uniform vec3 uWall,uSun,uDir; uniform float uLit; varying vec3 vP; flat varying vec3 vN; flat varying float vSeed,vH; varying float vD;
      float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      void main(){
        vec3 n=normalize(vN); float s1=h1(vec2(vSeed,3.)), s2=h1(vec2(vSeed,9.)), s3=h1(vec2(vSeed,17.));
        vec3 tint=mix(vec3(.82,.9,1.12),vec3(1.16,1.,.86),s1)*(.7+.6*s2);
        vec3 c=uWall*tint*(.62+.38*n.y)+uWall*uSun*max(dot(n,uDir),0.);
        if(n.y<.5){
          float u=dot(vP.xz,vec2(-n.z,n.x)), v=vP.y; float shop=step(v,3.9);
          vec2 size=vec2(mix(1.8,4.2,s2),mix(3.1,3.8,s1)); vec2 g=vec2(u,v-3.9)/size, id=floor(g), f=fract(g);
          float px=max(fwidth(g.x),fwidth(g.y)); vec2 w=vec2(mix(.18,.04,s3),.2);
          float e=px*.7+.01; vec2 a=smoothstep(w-e,w+e,f)*(1.-smoothstep(1.-w-e,1.-w+e,f)); float win=a.x*a.y*(1.-shop)*step(v,vH-.7);
          float r=h1(id+vSeed*7.), office=step(16.,vH), floorOn=step(.42,h1(vec2(id.y,vSeed+2.)));
          float on=mix(step(.72,r),floorOn*step(.25,r),office); float soft=clamp(px*1.3-.25,0.,1.); on=mix(on,mix(.28,.42,office),soft); win=mix(win,.5*(1.-shop),soft);
          vec3 lamp=mix(vec3(1.,.72,.38),mix(vec3(.72,.86,1.),vec3(1.,.92,.74),h1(id.yx+vSeed)),mix(.25,.8,office))*(.45+.75*h1(id+3.1));
          vec3 glass=mix(uWall*.45,uFog*.55,.5); c=mix(c,glass,win*.75); c+=lamp*win*on*uLit*.95;
          float bay=floor(u/4.6), q=h1(vec2(bay,vSeed+40.)), open=step(.5,q)*shop;
          vec3 sign=q>.92?vec3(1.,.2,.28):q>.84?vec3(.2,.95,.7):q>.76?vec3(.25,.6,1.):vec3(1.,.8,.5);
          float fu=fract(u/4.6), panel=smoothstep(.04,.08,fu)*(1.-smoothstep(.92,.96,fu)), near=1.-smoothstep(120.,420.,vD);
          c+=sign*open*panel*uLit*(v>2.9?1.15:.42*step(.35,v))*mix(.35,1.,near);
          float sb=floor(u/9.), sq=h1(vec2(sb,vSeed+71.)), sx=fract(u/9.)*9., top=min(vH-1.5,6.+sq*16.);
          float blade=step(.7,sq)*step(1.,sx)*step(sx,2.3)*step(4.8,v)*step(v,top)*step(9.,vH); float glyph=step(.25,fract(v/1.35))*.55+.45;
          c=mix(c,mix(sign.zxy,sign,s3)*glyph*1.25*uLit+c*(1.-uLit),blade*mix(.5,1.,near)*min(uLit,1.));
          c+=vec3(1.,.62,.3)*exp(-v*.22)*.06*uLit;
        } else { c*=.8+.25*h1(floor(vP.xz*.5)); }
        ${out} }`,
  });
  const road = new THREE.ShaderMaterial({
    uniforms: { ...fog, uRoad: { value: c3(l.road) }, uWalk: { value: c3(l.walk) }, uLamp: { value: l.lamp } }, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: `attribute vec4 ra; attribute vec2 rb; varying vec4 vA; varying vec2 vB; varying vec2 vXZ; varying float vD; void main(){ vA=ra; vB=rb; vXZ=position.xz; vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: fogFn + `uniform vec3 uRoad,uWalk; uniform float uLamp; varying vec4 vA; varying vec2 vB,vXZ; varying float vD;
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.99,78.23)))*43758.5); }
      float line(float x,float w){ float e=fwidth(x)*.8+.005; return (1.-smoothstep(w-e,w+e,abs(x)))*min(1.,w/e*.9); }
      void main(){
        float x=vA.x,s=vA.y,hw=vA.z,lane=vA.w; float pave=step(lane,-.5); vec3 c=mix(uRoad,uWalk,pave); c*=.94+.12*h(floor(vXZ*3.));
        float near=min(vB.x,vB.y), clear=smoothstep(hw+3.,hw+4.,near)*(1.-pave);
        float dash=smoothstep(0.,.08,fract(s/10.)-.0)*(1.-smoothstep(.5,.58,fract(s/10.))); dash=mix(dash,.5,clamp(fwidth(s)*.4,0.,1.));
        float m=0.; if(lane>.9){ m=line(abs(x)-hw+.45,.07)*.7; if(lane<1.5) m=max(m,line(x,.09)*(hw>6.?1.:dash)); else m=max(m,line(x,.08)*dash); if(hw>6.&&lane<1.5) m=max(m,line(abs(x)-hw*.5,.07)*dash); }
        float zebra=step(3.2,hw)*(1.-pave)*step(.5,lane)*smoothstep(hw+.4,hw+.5,near)*(1.-smoothstep(hw+3.1,hw+3.2,near))*step(abs(x),hw-.6)*step(.5,fract(x/1.1)); zebra=mix(zebra,zebra*.0+.0,clamp(fwidth(x)*.8,0.,1.));
        c=mix(c,vec3(.72,.73,.76)*mix(.62,1.,1.-uLamp),max(m*clear,zebra*.8));
        float p=abs(fract(s/34.)-.5)*34., pool=exp(-p*p*.012)*exp(-pow(max(abs(x)-hw*.4,0.),2.)*.02); c+=vec3(1.,.74,.5)*pool*uLamp*mix(.075,.06,pave);
        c+=vec3(1.,.8,.65)*.006*uLamp; ${out} }`,
  });
  const poly = new THREE.ShaderMaterial({
    uniforms: { ...fog, uWater: { value: c3(l.water) }, uGrass: { value: c3(l.grass) } }, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: `attribute float kind; varying float vK,vD; varying vec2 vXZ; void main(){ vK=kind; vXZ=position.xz; vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: fogFn + `uniform vec3 uWater,uGrass; varying float vK,vD; varying vec2 vXZ; void main(){ float r=sin(vXZ.x*.6+sin(vXZ.y*.35)*2.)*sin(vXZ.y*.9); vec3 c=vK<.5?uWater*(1.+.22*r)+uFog*.12:uGrass*(1.+.12*r); ${out} }`,
  });
  const deck = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x161a28, emissiveIntensity: l.lit });
  const cv = document.createElement("canvas"); cv.width = cv.height = 64; const g = cv.getContext("2d")!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,244,220,1)"); gr.addColorStop(.12, "rgba(255,205,140,.85)"); gr.addColorStop(.4, "rgba(255,160,80,.18)"); gr.addColorStop(1, "rgba(255,140,60,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const lamp = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(cv), size: 5.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: l.lamp, fog: true });
  return mats = { wall, road, poly, deck, lamp };
}

function wallMesh(m: Mesh, mat: THREE.Material) {
  const g = new THREE.BufferGeometry(); g.setAttribute("wpos", new THREE.BufferAttribute(m.pos, 4)); g.setAttribute("wnrm", new THREE.BufferAttribute(m.nrm, 4, true)); g.setIndex(new THREE.BufferAttribute(m.idx, 1));
  const lo = new THREE.Vector3(1e9, 0, 1e9), hi = new THREE.Vector3(-1e9, 0, -1e9);
  for (let i = 0; i < m.pos.length; i += 4) { lo.x = Math.min(lo.x, m.pos[i] / 4); hi.x = Math.max(hi.x, m.pos[i] / 4); lo.z = Math.min(lo.z, m.pos[i + 2] / 4); hi.z = Math.max(hi.z, m.pos[i + 2] / 4); hi.y = Math.max(hi.y, m.pos[i + 1] / 4); }
  g.boundingBox = new THREE.Box3(lo, hi); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  const mesh = new THREE.Mesh(g, mat); mesh.matrixAutoUpdate = false; return mesh;
}

export function buildMeshes(d: TileData, city: City, look: Look): TileMeshes {
  const M = materials(look), group = new THREE.Group(), cells: TileMeshes["cells"] = [], cs = city.tile / CELLS;
  const flat = (g: THREE.BufferGeometry, mat: THREE.Material, order: number) => { g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), city.tile * .9); const m = new THREE.Mesh(g, mat); m.renderOrder = order; group.add(m); };
  if (d.polys.idx.length) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(d.polys.pos, 3)); g.setAttribute("kind", new THREE.BufferAttribute(d.polys.kind, 1)); g.setIndex(new THREE.BufferAttribute(d.polys.idx, 1)); flat(g, M.poly, -8); }
  if (d.road.idx.length) {
    const at = { position: new THREE.BufferAttribute(d.road.pos, 3), ra: new THREE.BufferAttribute(d.road.a, 4), rb: new THREE.BufferAttribute(d.road.b, 2) };
    for (const [idx, o] of [[d.road.walkIdx, -7], [d.road.idx, -6]] as [Uint32Array, number][]) { const g = new THREE.BufferGeometry(); for (const [k, v] of Object.entries(at)) g.setAttribute(k, v); g.setIndex(new THREE.BufferAttribute(idx, 1)); flat(g, M.road, o); }
  }
  if (d.deck) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(d.deck.pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(d.deck.col, 3)); g.setIndex(new THREE.BufferAttribute(d.deck.idx, 1)); g.computeVertexNormals(); g.computeBoundingSphere(); group.add(new THREE.Mesh(g, M.deck)); }
  if (d.tall) group.add(wallMesh(d.tall, M.wall));
  for (const c of d.cells) { const mesh = wallMesh(c, M.wall); mesh.visible = false; group.add(mesh); cells.push({ mesh, mid: c.mid, x: ((c.cell % CELLS) + .5) * cs - city.tile / 2, z: (Math.floor(c.cell / CELLS) + .5) * cs - city.tile / 2 }); }
  if (look.lamp > 0) { const n = d.lamps.length / 2, p = new Float32Array(n * 3); for (let i = 0; i < n; i++) { p[i * 3] = d.lamps[i * 2]; p[i * 3 + 1] = 7.1; p[i * 3 + 2] = d.lamps[i * 2 + 1]; } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3)); const pts = new THREE.Points(g, M.lamp); pts.renderOrder = 5; group.add(pts); }
  return { group, cells };
}
export function disposeMeshes(t: TileMeshes) { t.group.traverse(o => { const g = (o as THREE.Mesh).geometry; if (g) g.dispose(); }); }
