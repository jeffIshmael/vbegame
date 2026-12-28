import * as THREE from "three";
import { World, type City } from "./world";
import { LOOKS } from "./look";
import { validateSpec, type GameSpec } from "./spec";
import { Traffic } from "./traffic";
import { Bot, Game } from "./game";
import { CarModel, headlights } from "./models";
import { Hud, $ } from "./hud";
import { Controls } from "./input";
import { Sound } from "./audio";
import { angDiff, yawOf } from "./car";

const q = new URLSearchParams(location.search), STEP = 1 / 120;
const fail = (m: string) => { $("load").hidden = true; $("error").hidden = false; $("error").textContent = m; };

async function boot() {
  const id = (q.get("game") ?? "night-taxi-tokyo").replace(/[^a-z0-9-]/g, ""), base = import.meta.env.BASE_URL;
  const get = async (u: string) => { const r = await fetch(base + u); if (!r.ok) throw new Error("We could not load this game. Check the link and your connection, then reload."); return r.json(); };
  const spec = await get(`specs/${id}.json`) as GameSpec, bad = validateSpec(spec); if (bad.length) throw new Error("This game's spec is not valid: " + bad.join("; "));
  const city = await get(`city/${spec.city}/city.json`) as City, look = LOOKS[spec.time];
  $("title").textContent = document.title = spec.title; $("tag").textContent = spec.tagline; $("credit").textContent = "Map data: " + city.attribution;

  let renderer: THREE.WebGLRenderer; try { renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>("view"), antialias: devicePixelRatio < 2, powerPreference: "high-performance" }); } catch { throw new Error("This game needs WebGL 2, which this browser does not have switched on."); }
  const controls = new Controls(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(62, 1, .4, 2600), hud = new Hud(), sound = new Sound();
  scene.fog = new THREE.Fog(look.fog, look.fogFar * .1, look.fogFar); scene.add(new THREE.HemisphereLight(new THREE.Color(look.fog).lerp(new THREE.Color(0xffffff), .55), look.ground, look.ambient)); const sun = new THREE.DirectionalLight(look.sun, look.sunPower * 1.6); sun.position.set(...look.sunAt); scene.add(sun);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2000, 24, 12), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { a: { value: new THREE.Color(look.fog) }, b: { value: new THREE.Color(look.skyTop) } }, vertexShader: `varying vec3 p; void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`, fragmentShader: `uniform vec3 a,b; varying vec3 p; void main(){gl_FragColor=vec4(mix(a,b,pow(clamp(p.y*1.7,0.,1.),.55)),1.);\n#include <colorspace_fragment>\n}` })); sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ depthWrite: false, uniforms: { g: { value: new THREE.Color(look.ground) }, f: { value: new THREE.Color(look.fog) }, r: { value: look.fogFar } }, vertexShader: `varying float d; void main(){vec4 m=modelViewMatrix*vec4(position,1.);d=-m.z;gl_Position=projectionMatrix*m;}`, fragmentShader: `uniform vec3 g,f; uniform float r; varying float d; void main(){float t=clamp(d/r,0.,1.);gl_FragColor=vec4(mix(g,f,t*t*(3.-2.*t)),1.);\n#include <colorspace_fragment>\n}` })); ground.renderOrder = -9; ground.frustumCulled = false; scene.add(ground);

  const world = new World(city, `${base}city/${spec.city}/`, look); scene.add(world.group); const at = world.toWorld(spec.start.lat, spec.start.lon);
  let ratio = Math.min(devicePixelRatio, controls.touch ? 1.75 : 2); if (controls.touch) world.range = .8; if (q.has("ratio")) ratio = +q.get("ratio")!;
  const size = () => { renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < 1 ? 74 : 60; cam.updateProjectionMatrix(); }; addEventListener("resize", size); size();
  const need = world.update(at.x, at.z); await new Promise<void>((ok, no) => { const t0 = performance.now(), t = setInterval(() => { const m = world.update(at.x, at.z); $("fill").style.transform = `scaleX(${Math.max(.06, 1 - m / Math.max(1, need))})`; if (!m) { clearInterval(t); ok(); } else if (performance.now() - t0 > 60000) { clearInterval(t); no(new Error("The city map did not load. Check your connection, then reload.")); } }, 60); });

  const me = new CarModel(spec.car.model, spec.car.color); me.add(headlights()); scene.add(me); const cops = [0, 1, 2].map(() => { const m = new CarModel("sedan", 0xf4f6f8, true); m.visible = false; scene.add(m); return m; });
  const traffic = new Traffic(world, Math.round(spec.traffic.density * (controls.touch ? 45 : 75))); scene.add(traffic.group);
  const glow = (color: number) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 60, 28, 1, true).translate(0, 30, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(color) }, t: { value: 0 } }, vertexShader: `varying float h; void main(){h=position.y/60.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`, fragmentShader: `uniform vec3 c; uniform float t; varying float h; void main(){float a=pow(1.-h,3.)*.5+.5*exp(-h*60.)+.12*step(.86,fract(h*9.-t*.6))*(1.-h);gl_FragColor=vec4(c*a,1.);}` })); m.renderOrder = 6; m.frustumCulled = false; scene.add(m); return m; };
  const beam = glow(0xff5fa2), rider = new THREE.Group(); { const mat = new THREE.MeshLambertMaterial({ color: 0xff7db4, emissive: 0x5a1c38 }), b = new THREE.Mesh(new THREE.CapsuleGeometry(.24, .75, 3, 8).translate(0, .85, 0), mat), h = new THREE.Mesh(new THREE.SphereGeometry(.18, 10, 8).translate(0, 1.62, 0), new THREE.MeshLambertMaterial({ color: 0xf0c8a4 })), a = new THREE.Mesh(new THREE.CapsuleGeometry(.07, .5, 2, 6).translate(0, .3, 0), mat); a.position.set(.28, 1.25, 0); rider.add(b, h, a); scene.add(rider); }
  const rGeo = new THREE.BufferGeometry(), rPos = new Float32Array(400 * 6), rIdx: number[] = []; for (let i = 0; i < 399; i++) rIdx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); rGeo.setAttribute("position", new THREE.BufferAttribute(rPos, 3).setUsage(THREE.DynamicDrawUsage)); rGeo.setIndex(rIdx);
  const ribbon = new THREE.Mesh(rGeo, new THREE.MeshBasicMaterial({ color: 0x36e0c8, transparent: true, opacity: .34, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: true })); ribbon.renderOrder = -5; ribbon.frustumCulled = false; scene.add(ribbon);

  let game: Game, bot = new Bot(), playing = false, over = false, camYaw = 0, seed = +(q.get("seed") ?? 0) || 1 + Math.floor(Math.random() * 1e6), clock = 0, acc = 0, shake = 0; const auto = q.has("bot");
  const reset = () => { game = new Game(spec, world, traffic, seed++); traffic.cars.forEach(c => c.on = false); for (let i = 0; i < 12; i++) traffic.step(0, game.car, [], true); camYaw = game.car.yaw; over = false; bot = new Bot(); hud.reset(); };
  const drawRoute = () => { const p = game.path; let n = 0; if (p && playing) for (let i = 0; i < p.x.length && n < 400; i++) { if (p.s[i] < game.along - 30 || p.s[i] > game.along + 700) continue; const a = Math.max(0, i - 1), b = Math.min(p.x.length - 1, i + 1), dx = p.x[b] - p.x[a], dz = p.z[b] - p.z[a], l = Math.hypot(dx, dz) || 1; rPos.set([p.x[i] - dz / l * 1.1, .02, p.z[i] + dx / l * 1.1, p.x[i] + dz / l * 1.1, .02, p.z[i] - dx / l * 1.1], n * 6); n++; } rGeo.setDrawRange(0, Math.max(0, n - 1) * 6); rGeo.attributes.position.needsUpdate = true; };
  const step = (dt: number) => { const i = auto ? bot.drive(game, dt) : controls.read(); game.step(dt, playing ? i : { throttle: 0, brake: 0, steer: 0, hand: false }); return i; };
  const look3 = new THREE.Vector3(); let camD = 7;
  const view = (dt: number, throttle: number) => {
    const c = game.car; clock += dt; world.update(c.x, c.z); me.pose(c); traffic.draw(); cops.forEach((m, i) => { const p = game.police[i]; m.visible = !!p; if (p) { m.pose(p.car); m.beacon.forEach((b, k) => { b.visible = Math.floor(clock * 7) % 2 === k; (b.material as THREE.MeshBasicMaterial).color.set(k ? 0x2a6bff : 0xff1a2e); }); } });
    beam.position.set(game.target.x, 0, game.target.z); (beam.material.uniforms.c.value as THREE.Color).set(game.phase === "drop" ? 0x36e0c8 : 0xff5fa2); beam.material.uniforms.t.value = clock; beam.visible = playing; const s = game.target.spot; rider.visible = playing && game.phase === "pickup"; if (s) { const w = s.edge.width / 2 + 1; rider.position.set(game.target.x + s.dz * w, 0, game.target.z - s.dx * w); } rider.rotation.y = yawOf(c.x - rider.position.x, c.z - rider.position.z); rider.children[2].rotation.z = -.5 + Math.sin(clock * 9) * .4; drawRoute();
    if (playing) { const back = c.speed < -2 ? c.yaw : Math.abs(c.speed) > 3 ? yawOf(c.vx, c.vz) : c.yaw; camYaw += angDiff(back - camYaw) * (1 - Math.exp(-dt * 5.5)); const v = Math.max(0, c.speed); shake = Math.max(0, shake - dt * 2.6); let D = 6.6 + v * .055; for (let d = 2.5; d < D; d += .5) if (world.wall(c.x + Math.sin(camYaw) * d, c.z + Math.cos(camYaw) * d, .5)) { D = Math.max(2.6, d - .4); break; } camD += (D - camD) * (1 - Math.exp(-dt * (D < camD ? 14 : 3))); cam.position.set(c.x + Math.sin(camYaw) * camD + Math.sin(clock * 71) * shake * .16, 2.75 + (6.6 - Math.min(6.6, camD)) * .35 + Math.sin(clock * 83) * shake * .1, c.z + Math.cos(camYaw) * camD); look3.set(c.x - Math.sin(camYaw) * 6, 1.35, c.z - Math.cos(camYaw) * 6); }
    else { const a = clock * .1 + .6; cam.position.set(c.x + Math.sin(c.yaw + a) * 7.5, 1.9, c.z + Math.cos(c.yaw + a) * 7.5); look3.set(c.x, innerWidth < 720 ? 2.6 : 1.5, c.z); }
    cam.lookAt(look3); sky.position.copy(cam.position); ground.position.set(cam.position.x, 0, cam.position.z);
    for (const k of game.sounds.splice(0)) { sound.play(k); if (k === "crash" || k === "bump") shake = k === "crash" ? 1 : .45; }
    if (playing) { hud.update(game, dt, camYaw); let cop = 1e9; for (const p of game.police) cop = Math.min(cop, Math.hypot(p.car.x - c.x, p.car.z - c.z)); sound.tick(c.speed, throttle, c.slip, cop, clock); if (!over && (game.phase === "won" || game.phase === "lost")) finish(); }
    renderer.render(scene, cam);
  };
  const finish = () => { over = true; sound.quiet(); const won = game.phase === "won", m = spec.mission; setTimeout(() => { playing = false; document.body.dataset.mode = "end"; $("result").textContent = won ? "Shift complete" : "Time's up"; $("sum").textContent = won ? `You earned ${m.currency}${game.money.toLocaleString("en")} with ${Math.ceil(game.left)} seconds left.` : `You earned ${m.currency}${game.money.toLocaleString("en")} of ${m.currency}${m.target.toLocaleString("en")}.`; $("facts").textContent = `${game.fares} ${game.fares === 1 ? "fare" : "fares"} · ${(game.stats.metres / 1000).toFixed(1)} km driven · top speed ${Math.round(game.stats.top * 3.6)} km/h · ${game.stats.crashes} ${game.stats.crashes === 1 ? "crash" : "crashes"}`; $("again").focus(); }, 1100); };
  const play = () => { sound.start(); if (game.time > 0) reset(); playing = true; document.body.dataset.mode = "play"; (document.activeElement as HTMLElement)?.blur(); };
  $("go").onclick = play; $("again").onclick = () => { reset(); play(); }; $("mute").onclick = () => { sound.mute(!sound.muted); $("mute").setAttribute("aria-pressed", String(sound.muted)); $("mute").textContent = sound.muted ? "Sound off" : "Sound on"; $("mute").blur(); };

  // Watch the frame rate and trade sharpness, then view distance, to keep it smooth.
  let slow = 0, fps = 60, frames = 0, sumT = 0, last = performance.now(); const showFps = q.has("stats"); $("fps").hidden = !showFps;
  const tune = (dt: number) => { frames++; sumT += dt; if (sumT < 1) return; fps = frames / sumT; frames = 0; sumT = 0; if (showFps) $("fps").textContent = `${Math.round(fps)} fps · ${(renderer.info.render.triangles / 1e6).toFixed(2)}M triangles · ${renderer.info.render.calls} calls · scale ${ratio.toFixed(2)} · view ${world.range.toFixed(2)}`; if (q.has("ratio") || document.hidden) return; slow = fps < 42 ? slow + 1 : 0; if (slow >= 2) { slow = 0; if (ratio > .8) { ratio = Math.max(.75, ratio * .82); size(); } else if (world.range > .5) world.range -= .15; } };
  reset(); $("load").hidden = true; $("go").hidden = false; document.body.dataset.mode = "start"; const api = { game: () => game, world, traffic, renderer, play, step, view, cam, fps: () => fps, manual: false }; (window as unknown as { vbegame: typeof api }).vbegame = api;
  renderer.setAnimationLoop(now => { if (api.manual) return; const dt = Math.min(.1, (now - last) / 1000); last = now; acc += dt; let th = 0; if (playing) while (acc >= STEP) { th = step(STEP).throttle; acc -= STEP; } else acc = 0; view(dt, th); tune(dt); }); if (auto) play();
}
boot().catch(e => { console.error(e); fail(e instanceof Error ? e.message : "Something went wrong. Reload to try again."); });
