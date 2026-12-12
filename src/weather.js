// Live weather from free, keyless sources:
//  - Open-Meteo: current conditions + hourly forecast (numbers that drive the scene)
//  - National Weather Service: active alerts and the plain-English short forecast
export const LAT = 38.888, LON = -77.093; // Clarendon, middle of the corridor

const OM_FIELDS = 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,showers,snowfall,snow_depth,weather_code,cloud_cover,visibility,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day';

// Try Open-Meteo first; if it's down or rate-limited, build the same data from NWS alone.
export async function fetchWeather() {
  let w;
  try { w = await fetchOpenMeteo(); } catch (e) { console.warn('Open-Meteo failed, using NWS:', e.message); w = await fetchNwsWeather(); }
  const [alerts, nwsText] = await Promise.all([fetchAlerts().catch(() => []), w.source === 'nws' ? null : fetchNwsShort().catch(() => null)]);
  if (nwsText) w.now.nws = nwsText;
  return { ...w, alerts, fetched: new Date() };
}

async function fetchOpenMeteo() {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
    `&current=${OM_FIELDS.replace(',precipitation_probability', '').replace(',snow_depth', '').replace(',visibility', '')}` +
    `&hourly=${OM_FIELDS}&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&timezone=America%2FNew_York&forecast_hours=26&past_hours=1`;
  const om = await (await fetch(url)).json();
  if (!om.hourly) throw new Error(om.reason || 'weather unavailable');

  const H = om.hourly;
  const hours = H.time.map((t, i) => toState({
    time: new Date(t + ':00' + offset(om.utc_offset_seconds)),
    temp: H.temperature_2m[i], feels: H.apparent_temperature[i], pop: H.precipitation_probability[i],
    precip: H.precipitation[i], snowfall: H.snowfall[i], snowDepth: H.snow_depth[i], code: H.weather_code[i],
    cloud: H.cloud_cover[i], vis: H.visibility[i], wind: H.wind_speed_10m[i], dir: H.wind_direction_10m[i], gust: H.wind_gusts_10m[i],
  }));
  // "now" = current block, filled out with the current hour's forecast for fields current lacks
  const C = om.current;
  const nowIdx = Math.max(0, hours.findIndex(h => h.time > new Date()) - 1);
  const ref = hours[nowIdx];
  const now = toState({
    time: new Date(), temp: C.temperature_2m, feels: C.apparent_temperature, pop: ref.pop,
    precip: C.precipitation, snowfall: C.snowfall, snowDepth: ref.snowDepth, code: C.weather_code,
    cloud: C.cloud_cover, vis: ref.vis, wind: C.wind_speed_10m, dir: C.wind_direction_10m, gust: C.wind_gusts_10m,
  });
  return { now, hours: hours.slice(nowIdx + 1), source: 'open-meteo' };
}

// ---------- NWS-only path ----------
// Gridpoint data comes as time series like {validTime: "2026-12-12T04:00:00+00:00/PT3H", value}.
function series(prop) {
  return (prop?.values || []).map(v => {
    const [start, dur] = v.validTime.split('/');
    const m = dur.match(/P(?:(\d+)D)?T?(?:(\d+)H)?/);
    const hrs = (+(m?.[1] || 0)) * 24 + (+(m?.[2] || 0)) || 1;
    return { t0: new Date(start).getTime(), hrs, value: v.value };
  });
}
function valueAt(ser, t, perHour = false) {
  const e = ser.find(x => t >= x.t0 && t < x.t0 + x.hrs * 3600e3);
  if (!e || e.value == null) return null;
  return perHour ? e.value / e.hrs : e.value;
}
const cToF = c => c == null ? null : c * 9 / 5 + 32;
const kmhToMph = k => k == null ? null : k * 0.621371;
const mmToIn = m => m == null ? 0 : m / 25.4;

// Turn NWS's text ("Chance Light Rain", "Mostly Cloudy") into a WMO-style code
export function codeFromText(text = '', sky = 0) {
  const t = text.toLowerCase();
  if (/thunder/.test(t)) return 95;
  if (/snow|flurr|sleet|wintry/.test(t)) return /heavy/.test(t) ? 75 : /light|flurr|chance/.test(t) ? 71 : 73;
  if (/freezing rain|freezing drizzle/.test(t)) return 66;
  if (/drizzle/.test(t)) return 53;
  if (/shower/.test(t)) return /heavy/.test(t) ? 82 : 80;
  if (/rain/.test(t)) return /heavy/.test(t) ? 65 : /light|chance|slight/.test(t) ? 61 : 63;
  if (/fog|haze|mist/.test(t)) return 45;
  if (sky >= 88 || /overcast|cloudy/.test(t) && !/partly|mostly sunny|mostly clear/.test(t) && !/mostly cloudy/.test(t)) return 3;
  if (sky >= 50 || /mostly cloudy|partly/.test(t)) return 2;
  if (sky >= 20) return 1;
  return 0;
}

async function fetchNwsWeather() {
  const pt = await (await fetch(`https://api.weather.gov/points/${LAT},${LON}`)).json();
  const [grid, hourly] = await Promise.all([
    fetch(pt.properties.forecastGridData).then(r => r.json()),
    fetch(pt.properties.forecastHourly).then(r => r.json()),
  ]);
  const g = grid.properties;
  const S = { sky: series(g.skyCover), qpf: series(g.quantitativePrecipitation), snow: series(g.snowfallAmount), vis: series(g.visibility),
    wind: series(g.windSpeed), dir: series(g.windDirection), gust: series(g.windGust), temp: series(g.temperature), feels: series(g.apparentTemperature), pop: series(g.probabilityOfPrecipitation) };
  const periods = hourly.properties.periods;
  const hours = periods.slice(0, 26).map(p => {
    const t = new Date(p.startTime).getTime() + 1;
    const sky = valueAt(S.sky, t) ?? 0;
    const precip = mmToIn(valueAt(S.qpf, t, true));
    return toState({
      time: new Date(p.startTime), temp: cToF(valueAt(S.temp, t)) ?? p.temperature, feels: cToF(valueAt(S.feels, t)) ?? p.temperature,
      pop: valueAt(S.pop, t) ?? p.probabilityOfPrecipitation?.value ?? 0, precip, snowfall: mmToIn(valueAt(S.snow, t, true)), snowDepth: 0,
      code: codeFromText(p.shortForecast, sky), cloud: sky, vis: valueAt(S.vis, t) ?? 16000,
      wind: kmhToMph(valueAt(S.wind, t)) ?? parseFloat(p.windSpeed), dir: valueAt(S.dir, t) ?? 0, gust: kmhToMph(valueAt(S.gust, t)) ?? 0,
      nws: p.shortForecast,
    });
  });
  // current conditions from the nearest airport observation (DCA), if fresh
  let now = { ...hours[0], time: new Date() };
  try {
    const ob = (await (await fetch('https://api.weather.gov/stations/KDCA/observations/latest')).json()).properties;
    if (Date.now() - new Date(ob.timestamp).getTime() < 2 * 3600e3 && ob.temperature.value != null) {
      const temp = cToF(ob.temperature.value);
      const feels = cToF(ob.windChill.value ?? ob.heatIndex.value ?? ob.temperature.value);
      now = toState({ ...hours[0], time: new Date(), temp, feels, wind: kmhToMph(ob.windSpeed.value) ?? hours[0].wind, dir: ob.windDirection.value ?? hours[0].dir,
        gust: kmhToMph(ob.windGust.value) ?? hours[0].gust, vis: ob.visibility.value ?? hours[0].vis, nws: ob.textDescription || hours[0].nws,
        code: ob.textDescription ? codeFromText(ob.textDescription, hours[0].cloud) : hours[0].code });
    }
  } catch {}
  return { now, hours: hours.slice(1), source: 'nws' };
}

function offset(sec) {
  const s = sec < 0 ? '-' : '+', a = Math.abs(sec);
  return s + String(Math.floor(a / 3600)).padStart(2, '0') + ':' + String((a % 3600) / 60).padStart(2, '0');
}

async function fetchAlerts() {
  const r = await fetch(`https://api.weather.gov/alerts/active?point=${LAT},${LON}`, { headers: { Accept: 'application/geo+json' } });
  const j = await r.json();
  return (j.features || []).map(f => f.properties.headline || f.properties.event);
}

async function fetchNwsShort() {
  const p = await (await fetch(`https://api.weather.gov/points/${LAT},${LON}`)).json();
  const f = await (await fetch(p.properties.forecastHourly)).json();
  return f.properties.periods[0].shortForecast;
}

// WMO weather codes → description, icon and what to draw
const CODES = {
  0: ['Clear', '☀️'], 1: ['Mostly clear', '🌤️'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁️'],
  45: ['Fog', '🌫️'], 48: ['Freezing fog', '🌫️'],
  51: ['Light drizzle', '🌦️'], 53: ['Drizzle', '🌦️'], 55: ['Heavy drizzle', '🌧️'], 56: ['Freezing drizzle', '🌧️'], 57: ['Freezing drizzle', '🌧️'],
  61: ['Light rain', '🌦️'], 63: ['Rain', '🌧️'], 65: ['Heavy rain', '🌧️'], 66: ['Freezing rain', '🌧️'], 67: ['Freezing rain', '🌧️'],
  71: ['Light snow', '🌨️'], 73: ['Snow', '🌨️'], 75: ['Heavy snow', '❄️'], 77: ['Snow grains', '🌨️'],
  80: ['Rain showers', '🌦️'], 81: ['Rain showers', '🌧️'], 82: ['Heavy showers', '⛈️'], 85: ['Snow showers', '🌨️'], 86: ['Heavy snow showers', '❄️'],
  95: ['Thunderstorm', '⛈️'], 96: ['Thunderstorm, hail', '⛈️'], 99: ['Thunderstorm, hail', '⛈️'],
};

// Normalize raw numbers into what the renderer needs
export function toState(r) {
  const [desc, icon] = CODES[r.code] || ['—', '🌡️'];
  const snowy = [71, 73, 75, 77, 85, 86].includes(r.code) || (r.snowfall > 0 && r.temp <= 34);
  const wet = (r.precip || 0) > 0 || (r.code >= 51 && r.code <= 99 && !snowy);
  // intensity 0..1: 0.1 in/h is moderate rain, 0.3+ is heavy
  let intensity = Math.min(1, (r.precip || 0) / 0.3);
  if (r.code >= 51 && intensity < 0.15) intensity = r.code % 10 >= 5 || r.code >= 65 ? 0.6 : r.code % 10 >= 3 ? 0.35 : 0.15;
  return {
    ...r, desc, icon,
    precipType: snowy ? 'snow' : wet ? 'rain' : 'none',
    intensity: snowy || wet ? intensity : 0,
    storm: r.code >= 95,
    fog: r.code === 45 || r.code === 48 || (r.vis != null && r.vis < 2000),
    cloud01: (r.cloud ?? 0) / 100,
    snowCover: Math.min(1, ((r.snowDepth || 0) * 39.37) / 3), // meters → inches, full cover at 3"
  };
}

// Test presets so every effect can be previewed regardless of today's weather
export function preset(name, base) {
  const b = { ...base };
  const set = o => toState({ ...b, ...o });
  switch (name) {
    case 'clear': return set({ feels: b.temp, code: 0, cloud: 5, precip: 0, snowfall: 0, wind: 4, gust: 8, vis: 30000, snowDepth: 0, pop: 0 });
    case 'rain': return set({ code: 63, cloud: 95, precip: 0.15, snowfall: 0, wind: 12, gust: 22, vis: 8000, snowDepth: 0, pop: 90, temp: Math.max(45, b.temp), feels: Math.max(45, b.temp) - 4 });
    case 'storm': return set({ code: 95, cloud: 100, precip: 0.5, snowfall: 0, wind: 25, gust: 45, vis: 3000, snowDepth: 0, pop: 100, temp: Math.max(68, b.temp), feels: Math.max(68, b.temp) });
    case 'snow': return set({ code: 73, cloud: 100, precip: 0.08, snowfall: 0.5, wind: 10, gust: 18, vis: 2500, snowDepth: 0.08, pop: 90, temp: 28, feels: 19 });
    case 'fog': return set({ code: 45, cloud: 100, precip: 0, snowfall: 0, wind: 2, gust: 4, vis: 400, snowDepth: 0, pop: 5 });
    default: return base;
  }
}

export function advice(s) {
  const tips = [];
  if (s.precipType === 'snow') tips.push('Snow — wear boots and give yourself extra time.');
  else if (s.precipType === 'rain' || s.pop >= 50) tips.push(s.storm ? 'Storms — best to wait it out if you can.' : 'Bring an umbrella.');
  else if (s.pop >= 25) tips.push('Small chance of rain; a compact umbrella wouldn\'t hurt.');
  if (s.feels <= 32) tips.push('Bundle up, it feels below freezing.');
  else if (s.feels <= 50) tips.push('Jacket weather.');
  else if (s.feels >= 88) tips.push('Hot out — bring water.');
  if (s.gust >= 30) tips.push(`Gusty, up to ${Math.round(s.gust)} mph.`);
  if (s.fog) tips.push('Low visibility — careful driving.');
  return tips.join(' ');
}

export function compass(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) / 45)) % 8];
}
