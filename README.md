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
- **Minimize** (the – button by the title): hide the controls and keep just the weather readout. It remembers your choice.
- **Go to**: fly to Ballston, Clarendon, Courthouse, Rosslyn, Thomas Jefferson, an overview, or street level. You can also click the place labels.
- **Thomas Jefferson = light mode**: picking Thomas Jefferson shows only the 1-mile circle around the school (its own small data file, about a quarter of the triangles of the whole map), so it runs much better on slower computers. **Show whole map** at the top brings everything back. The app remembers which one you used last.
- **Radar** (top right): live NWS radar for about 10 miles around where you're looking, playing the last ~45 minutes as a loop so you can see which way rain is heading. Pause shows the latest scan; ⤢ makes it bigger; – hides it.
- **Moving around**: drag to move the map, right-drag (or Shift-drag) to rotate and tilt, scroll to zoom. On a phone, one finger moves and two fingers zoom and rotate. **Orient north** (top right) turns the view so north is up, and its needle always shows which way north is.
- **Try other weather**: preview rain, storm, snow, fog or night no matter what it's doing outside.
- URL options: `?look=stylized`, `?view=Rosslyn` (`?view=Thomas%20Jefferson` opens the light 1-mile view), `?preset=snow`, `?hour=14` (force the time of day).

Weather refreshes every 10 minutes.

## Data (all free, no API keys)

- **Realistic look**: Arlington County open GIS data: measured heights for every building roof section, the county's 2024 3-inch aerial photo (draped on the ground and roofs), trees from the 2023 tree-canopy survey and park tree inventory, and real street-light positions. The photo streams in ~350 m tiles: a low-detail overview covers everything, sharp tiles load near the camera.

- **Map**: OpenStreetMap buildings, roads, parks and trees, baked into `public/data/corridor.json`.
- **Terrain**: Copernicus DEM heights via the Open-Meteo elevation API.
- **Radar**: NWS NEXRAD super-resolution reflectivity from the Sterling, VA radar (KLWX), as map tiles from the [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/GIS/ridge.phtml) (falls back to their national mosaic); base map © OpenStreetMap contributors © CARTO.
- **Weather**: [Open-Meteo](https://open-meteo.com) for current conditions and the hourly forecast; if it's unavailable the app switches to the [National Weather Service API](https://www.weather.gov/documentation/services-web-api) alone. NWS also supplies alerts and forecast wording.

To re-download everything for the area in `tools/bbox.json`:

```bash
npm run fetch-map                                   # OpenStreetMap roads/parks + terrain → public/data/corridor.json
tools/fetch-county.sh full -77.121 38.866 -77.063 38.901   # county buildings, trees, lights
tools/fetch-ortho-tiles.sh                          # aerial photo tiles → public/data/ortho/
node tools/build-full.mjs                           # → public/data/city.json
```

The 1-mile Thomas Jefferson area (`tools/bbox-tj.json`) is built the same way into `public/data/tj.json`, sharing the photo tiles:

```bash
NO_ORTHO=1 tools/fetch-county.sh tj1mi -77.117 38.854 -77.077 38.887
AREA=tj bash tools/fetch-osm.sh && AREA=tj node tools/build-data.mjs
AREA=tj tools/fetch-ortho-tiles.sh
AREA=tj node tools/build-full.mjs
```

## Code

- `src/map.js`: turns map data into terrain, buildings, roofs, roads, parks and trees
- `src/tiles.js`: streams the aerial photo tiles near the camera
- `src/looks.js`: the realistic and stylized materials and colors
- `src/weather.js`: fetching and normalizing weather, presets, advice text
- `src/effects.js`: rain, snow, clouds and lightning
- `src/radar.js`: the radar box
- `src/sun.js`: sun position for any time
- `src/main.js`: scene setup, UI, and how weather drives the scene

Map data © OpenStreetMap contributors (ODbL).
