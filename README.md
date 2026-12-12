# CityWeather: Rosslyn–Ballston in 3D with live weather

A three.js 3D map of Arlington's Rosslyn–Ballston corridor (Ballston, Clarendon, Courthouse, Rosslyn) down to Thomas Jefferson Middle School that draws the current and forecast weather on the city: rain, snow, wind, clouds, fog, lightning, and the real sun position and night lighting.

| Realistic | Stylized |
|---|---|
| ![realistic](docs/realistic.png) | ![stylized](docs/stylized.png) |

| Rain | Snow | Night |
|---|---|---|
| ![rain](docs/rain.png) | ![snow](docs/snow.png) | ![night](docs/night.png) |

## Open it

Every push to `main` is published automatically by GitHub Actions to GitHub Pages: **https://cookiecrisp13.github.io/CityWeather/** (once Pages is turned on under Settings → Pages → Source: GitHub Actions).

## Run it locally

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173, also reachable from other devices on your network
```

For an always-on copy on your home network: `npm start` builds it and serves it on port 8080 (open `http://<this-computer's-ip>:8080` from your phone). The `dist/` folder it builds is plain static files, so any web server works too.

## Using it

- **Readout**: temperature, feels-like, rain chance, wind, clouds, visibility, plus a short "what to bring" tip and any National Weather Service alerts.
- **When slider**: scrub up to 24 hours ahead; the scene, sun and readout all change to that hour.
- **Look**: switch between realistic and stylized (toon) rendering.
- **Go to**: fly to Ballston, Clarendon, Courthouse, Rosslyn, Thomas Jefferson, an overview, or street level. You can also click the place labels.
- **Moving around**: drag to move the map, right-drag (or Shift-drag) to rotate and tilt, scroll to zoom. On a phone, one finger moves and two fingers zoom and rotate. **Orient north** (top right) turns the view so north is up, and its needle always shows which way north is.
- **Try other weather**: preview rain, storm, snow, fog or night no matter what it's doing outside.
- URL options: `?look=stylized`, `?view=Rosslyn`, `?preset=snow`, `?hour=14` (force the time of day).
- **High-detail test area**: `?area=tj` shows the blocks around Thomas Jefferson Middle School built from Arlington County data: measured building heights, the 2024 3-inch aerial photo on the ground and roofs, trees from the county canopy survey, and real street-light positions. Rebuild it with `tools/fetch-county.sh tj -77.1005 38.8658 -77.0921 38.8742 && node tools/build-county.mjs tj`.

Weather refreshes every 10 minutes.

## Data (all free, no API keys)

- **Map**: OpenStreetMap buildings, roads, parks and trees, baked into `public/data/corridor.json`.
- **Terrain**: Copernicus DEM heights via the Open-Meteo elevation API.
- **Weather**: [Open-Meteo](https://open-meteo.com) for current conditions and the hourly forecast; if it's unavailable the app switches to the [National Weather Service API](https://www.weather.gov/documentation/services-web-api) alone. NWS also supplies alerts and forecast wording.

To re-download the map (for example to change the area in `tools/bbox.json`): `npm run fetch-map`.

## Code

- `src/map.js`: turns map data into terrain, buildings, roads, parks and trees
- `src/looks.js`: the realistic and stylized materials and colors
- `src/weather.js`: fetching and normalizing weather, presets, advice text
- `src/effects.js`: rain, snow, clouds and lightning
- `src/sun.js`: sun position for any time
- `src/main.js`: scene setup, UI, and how weather drives the scene

Map data © OpenStreetMap contributors (ODbL).
