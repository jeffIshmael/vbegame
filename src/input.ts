import type { Input } from "./car";
import { $ } from "./hud";
const KEYS: Record<string, string> = { ArrowUp: "gas", KeyW: "gas", ArrowDown: "brake", KeyS: "brake", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", Space: "hand" };
export class Controls {
  private on = new Set<string>(); touch = matchMedia("(pointer: coarse)").matches;
  constructor() {
    addEventListener("keydown", e => { const k = KEYS[e.code]; if (k && !(e.target instanceof HTMLButtonElement && e.code === "Space")) { this.on.add(k); e.preventDefault(); } }); addEventListener("keyup", e => { const k = KEYS[e.code]; if (k) this.on.delete(k); }); addEventListener("blur", () => this.on.clear());
    for (const k of ["gas", "brake", "left", "right", "hand"]) { const b = $("t-" + k), up = () => { this.on.delete(k); b.classList.remove("down"); }; b.addEventListener("pointerdown", e => { e.preventDefault(); b.setPointerCapture(e.pointerId); this.on.add(k); b.classList.add("down"); }); b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up); b.addEventListener("contextmenu", e => e.preventDefault()); }
    addEventListener("pointerdown", e => { if (e.pointerType === "touch") { this.touch = true; document.body.classList.add("touch"); } }, true); if (this.touch) document.body.classList.add("touch");
  }
  read(): Input { const h = (k: string) => this.on.has(k) ? 1 : 0; return { throttle: h("gas"), brake: h("brake"), steer: h("right") - h("left"), hand: this.on.has("hand") }; }
}
