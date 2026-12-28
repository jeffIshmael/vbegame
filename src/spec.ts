/**
 * The game spec: the contract between whoever designs a game (a person today, the AI in phase 2) and the engine.
 * Every setting has an allowed range, and nothing runs until validateSpec() returns no errors.
 */
export interface Place { name: string; lat: number; lon: number }
export interface GameSpec {
  version: 1; title: string; tagline: string; city: string; genre: "driving"; time: "night" | "dusk" | "day";
  start: { lat: number; lon: number };
  car: { model: "taxi" | "sedan"; color: string; topSpeedKmh: number; acceleration: number; grip: number };
  traffic: { density: number };
  mission: { type: "taxi"; timeLimitSec: number; bonusSecPerFare: number; target: number; currency: string; baseFare: number; farePerKm: number; minKm: number; maxKm: number; places: Place[] };
  police: { cars: number; startAfterFares: number; fine: number; topSpeedKmh: number };
}
const RANGES: Record<string, [number, number]> = {
  "start.lat": [-90, 90], "start.lon": [-180, 180], "car.topSpeedKmh": [60, 260], "car.acceleration": [3, 14], "car.grip": [5, 16], "traffic.density": [0, 1],
  "mission.timeLimitSec": [60, 600], "mission.bonusSecPerFare": [0, 60], "mission.target": [1, 1e6], "mission.baseFare": [0, 1e5], "mission.farePerKm": [0, 1e5], "mission.minKm": [0.3, 5], "mission.maxKm": [0.6, 8],
  "police.cars": [0, 3], "police.startAfterFares": [0, 20], "police.fine": [0, 1e5], "police.topSpeedKmh": [40, 260],
};
const CHOICES: Record<string, unknown[]> = { version: [1], genre: ["driving"], time: ["night", "dusk", "day"], "car.model": ["taxi", "sedan"], "mission.type": ["taxi"] };
const TEXT: Record<string, number> = { title: 40, tagline: 160, city: 40, "mission.currency": 3 };

export function validateSpec(s: unknown): string[] {
  const get = (p: string) => p.split(".").reduce<any>((o, k) => o?.[k], s), err: string[] = [];
  for (const [p, [lo, hi]] of Object.entries(RANGES)) { const v = get(p); if (typeof v !== "number" || !(v >= lo && v <= hi)) err.push(`${p} must be a number from ${lo} to ${hi}`); }
  for (const [p, c] of Object.entries(CHOICES)) if (!c.includes(get(p))) err.push(`${p} must be one of ${c.join(", ")}`);
  for (const [p, n] of Object.entries(TEXT)) { const v = get(p); if (typeof v !== "string" || !v || v.length > n) err.push(`${p} must be text of 1 to ${n} characters`); }
  if (!/^[a-z0-9-]+$/.test(get("city") ?? "")) err.push("city must be a city pack id");
  if (!/^#[0-9a-f]{6}$/i.test(get("car.color") ?? "")) err.push("car.color must look like #ffcc00");
  const pl = get("mission.places");
  if (!Array.isArray(pl) || pl.length < 4 || pl.length > 60) err.push("mission.places needs 4 to 60 places");
  else pl.forEach((p, i) => { if (typeof p?.name !== "string" || !p.name || p.name.length > 40 || !(Math.abs(p.lat) <= 90) || !(Math.abs(p.lon) <= 180)) err.push(`mission.places[${i}] needs a name, lat and lon`); });
  if (get("mission.minKm") >= get("mission.maxKm")) err.push("mission.minKm must be below mission.maxKm");
  return err;
}
