# vbegame

Phase 1 of a prompt-to-game platform: a browser engine that plays games described by a spec file, set in real cities.
The first game is **Night Taxi Tokyo**, written by hand. Phase 2 will have an AI write the spec from a player's prompt.

## Run it

```
npm install
npm run dev
```

`npm run build` writes the site to `dist/`. Vercel needs no extra settings.

## Useful links while testing

- `/?stats` shows the frame rate.
- `/?bot` lets the test bot drive.
- `/?game=night-taxi-tokyo` picks a spec from `public/specs/`.

## How it fits together

| Path | What it does |
| --- | --- |
| `public/specs/*.json` | Game specs: city, car, traffic, mission, police |
| `src/spec.ts` | The spec's allowed settings and ranges. Nothing runs until a spec passes |
| `src/game.ts` | Rules: fares, clock, police, winning and losing. Also the test bot |
| `src/world.ts`, `src/tile.ts`, `src/meshes.ts` | Loads city tiles near the car and draws them |
| `src/graph.ts` | Road network, directions and routes |
| `src/car.ts`, `src/traffic.ts` | Driving physics and other cars |
| `tools/bake_city.py` | Makes a city pack from Overture Maps |
| `tools/playtest.mjs` | A bot plays the built game in hidden Chrome and must win |

## Add a city

```
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python tools/bake_city.py --name Nairobi --lat -1.2864 --lon 36.8172 --cache cache/nairobi --out public/city/nairobi
```

Use a separate `--cache` folder for each city, and `--side right` where people drive on the right.

## Map data

City packs come from [Overture Maps](https://overturemaps.org), which includes © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors' data under the ODbL. Keep the credit on the game's start screen. Many building heights are estimates.
