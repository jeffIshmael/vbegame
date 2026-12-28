/** Colours and light levels for each time of day a spec can ask for. */
export interface Look { skyTop: number; fog: number; ground: number; grass: number; water: number; road: number; walk: number; tree: number; ambient: number; sun: number; sunAt: [number, number, number]; sunPower: number; lit: number; lamp: number; wall: [number, number, number]; fogFar: number }
export const LOOKS: Record<"night" | "dusk" | "day", Look> = {
  night: { skyTop: 0x050a1c, fog: 0x1c2547, ground: 0x272b3b, grass: 0x10281f, water: 0x0a1a3a, road: 0x1d202c, walk: 0x343849, tree: 0x2b5a45, ambient: 2.2, sun: 0x8fa8ff, sunAt: [-.5, .8, .3], sunPower: .9, lit: 1, lamp: 1, wall: [.045, .052, .095], fogFar: 1500 },
  dusk: { skyTop: 0x2b2a63, fog: 0xe08a6d, ground: 0x4a4456, grass: 0x3a5540, water: 0x7a5f86, road: 0x3a3947, walk: 0x6a6272, tree: 0x4c6b46, ambient: 2, sun: 0xffa36b, sunAt: [-.8, .35, .1], sunPower: 2.2, lit: .7, lamp: .6, wall: [.26, .19, .22], fogFar: 1700 },
  day: { skyTop: 0x3f8fe0, fog: 0xc4dcef, ground: 0x9a9c98, grass: 0x6fa054, water: 0x4c8fc0, road: 0x55585f, walk: 0xb0aea8, tree: 0x4e8a3e, ambient: 2.6, sun: 0xfff1d6, sunAt: [-.5, .8, .35], sunPower: 2.4, lit: 0, lamp: 0, wall: [.62, .6, .56], fogFar: 2000 },
};
