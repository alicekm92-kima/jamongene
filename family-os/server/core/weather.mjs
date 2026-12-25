// Open-Meteo forecast + air quality (no key), the same source as the family dashboard.
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const AIR = 'https://air-quality-api.open-meteo.com/v1/air-quality';

/** Forecast for one day (YYYY-MM-DD, Asia/Seoul). Air quality failing leaves dust null, not "good". */
export async function fetchDayWeather({ latitude, longitude, day, fetchImpl = fetch }) {
  const common = { latitude, longitude, timezone: 'Asia/Seoul', start_date: day, end_date: day };
  const fq = new URLSearchParams({ ...common,
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' });
  const res = await fetchImpl(`${FORECAST}?${fq}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`날씨 응답 오류(${res.status})`);
  const f = await res.json();

  let air = null;
  try {
    const aq = new URLSearchParams({ ...common, hourly: 'pm10,pm2_5' });
    const r = await fetchImpl(`${AIR}?${aq}`, { signal: AbortSignal.timeout(10_000) });
    if (r.ok) air = (await r.json()).hourly;
  } catch { /* dust stays unknown */ }

  const hour = (series, h) => {
    const i = f.hourly.time.findIndex(t => Number(t.slice(11, 13)) === h);
    return i < 0 ? null : series[i];
  };
  const daytime = (series, times) => series.filter((_, i) => { const h = Number(times[i].slice(11, 13)); return h >= 7 && h <= 21; })
    .filter(v => v != null);
  return {
    day,
    code: f.daily.weather_code[0],
    max: f.daily.temperature_2m_max[0],
    min: f.daily.temperature_2m_min[0],
    pop: Math.max(0, ...daytime(f.hourly.precipitation_probability, f.hourly.time)),
    codes: daytime(f.hourly.weather_code, f.hourly.time),
    at: h => ({ temp: hour(f.hourly.temperature_2m, h), feels: hour(f.hourly.apparent_temperature, h), code: hour(f.hourly.weather_code, h) }),
    pm10: air ? maxOrNull(daytime(air.pm10, air.time)) : null,
    pm25: air ? maxOrNull(daytime(air.pm2_5, air.time)) : null,
  };
}

const maxOrNull = list => list.length ? Math.max(...list) : null;
