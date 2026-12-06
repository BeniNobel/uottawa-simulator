// Live uOttawa: the game clock follows the real time on campus (America/Toronto), and the sky follows the real
// weather there (Open-Meteo, free, no key), refreshed every 30 minutes and eased in over half a minute.
//
// Time: sky.js models one day (21 June, PDT), its palette keyed to that day's clock. The real day has its own
// sunrise, solar noon and sunset, so the real clock is mapped piecewise onto the model's: real sunrise -> model
// sunrise, noon -> noon, sunset -> sunset, the night between them stretched to fit. Sunset in the game lands on
// the minute it happens on campus; the clock shown is the real one.
//
// Weather: cloud cover, fog/visibility and rain go to sky.js weatherPalette (cover, flat grey light, haze), and rain
// draws as one LineSegments of falling streaks wrapped round the camera (one draw call, hidden when dry).
import * as THREE from "three";
import { sunDir } from "./sky.js";

const LAT = 45.42435,
  LON = -75.68631,
  TZ = "America/Toronto";
const URL_WX =
  `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}` +
  "&current=weather_code,cloud_cover,precipitation,visibility,wind_speed_10m,wind_direction_10m,temperature_2m&temperature_unit=celsius&wind_speed_unit=ms";
const REFRESH = 30 * 60e3,
  EASE = 30; // s to blend into new weather
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- real clock + sun
const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  timeZoneName: "shortOffset",
});
export function ottawaNow(date = new Date()) {
  const p = Object.fromEntries(
    fmt.formatToParts(date).map((x) => [x.type, x.value]),
  );
  const off = +(p.timeZoneName.match(/GMT([+-]\d+)/)?.[1] ?? -5);
  return {
    y: +p.year,
    mo: +p.month,
    d: +p.day,
    hour: +p.hour + p.minute / 60 + p.second / 3600,
    off,
  };
}
// Sunrise, solar noon, and sunset at the Ottawa coordinates above. The NOAA
// approximation uses -0.833 degrees to include refraction and the solar disc.
function sunTimes({ y, mo, d, off }) {
  const n = Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(y, 0, 0)) / 864e5);
  const g = ((2 * Math.PI) / 365) * (n - 1);
  const eot =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g)); // min
  const dec =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const noon = 12 + (-4 * LON - eot) / 60 + off; // 720 - 4*lon - eot minutes UTC, to local
  const c =
    (Math.sin(-0.833 * D2R) - Math.sin(LAT * D2R) * Math.sin(dec)) /
    (Math.cos(LAT * D2R) * Math.cos(dec));
  const H = Math.acos(Math.max(-1, Math.min(1, c))) / D2R / 15;
  return { rise: noon - H, noon, set: noon + H };
}
// the same three moments on sky.js's model day, found from its own sun (so the map lands exactly on its arc)
const MODEL = (() => {
  const v = new THREE.Vector3(),
    h0 = Math.sin(-0.833 * D2R),
    alt = (h) => sunDir(h, v).y - h0;
  const root = (a, b) => {
    for (let i = 0; i < 40; i++) {
      const m = (a + b) / 2;
      alt(a) < 0 === alt(m) < 0 ? (a = m) : (b = m);
    }
    return (a + b) / 2;
  };
  let noon = 12,
    best = -2;
  for (let h = 10; h < 16; h += 0.01) {
    const y = sunDir(h, v).y;
    if (y > best) {
      best = y;
      noon = h;
    }
  }
  return { rise: root(noon - 10, noon), noon, set: root(noon, noon + 10) };
})();
const lerpMap = (r, a0, a1, b0, b1) => b0 + ((r - a0) / (a1 - a0)) * (b1 - b0);
export function modelHour(now = ottawaNow()) {
  const R = sunTimes(now),
    M = MODEL;
  let r = now.hour,
    h;
  if (r >= R.rise && r < R.noon) h = lerpMap(r, R.rise, R.noon, M.rise, M.noon);
  else if (r >= R.noon && r < R.set)
    h = lerpMap(r, R.noon, R.set, M.noon, M.set);
  else {
    if (r < R.rise) r += 24;
    h = lerpMap(r, R.set, R.rise + 24, M.set, M.rise + 24);
  }
  return ((h % 24) + 24) % 24;
}
const hhmm = (h) => {
  const m = Math.floor(h * 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

// ---------------------------------------------------------------- weather
// WMO weather codes -> rain 0..1 and fog 0..1
const RAIN = {
  51: 0.2,
  53: 0.3,
  55: 0.4,
  56: 0.25,
  57: 0.4,
  61: 0.45,
  63: 0.7,
  65: 1,
  66: 0.45,
  67: 0.8,
  80: 0.5,
  81: 0.75,
  82: 1,
  95: 1,
  96: 1,
  99: 1,
  71: 0.3,
  73: 0.5,
  75: 0.7,
  77: 0.3,
  85: 0.5,
  86: 0.7,
};
const NAMES = {
  0: "Clear",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Freezing fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  85: "Snow showers",
  86: "Heavy snow showers",
  80: "Showers",
  81: "Showers",
  82: "Heavy showers",
  95: "Thunderstorm",
  96: "Thunderstorm",
  99: "Thunderstorm",
};
function readWeather(c) {
  const code = c.weather_code ?? 0,
    vis = c.visibility ?? 20000;
  // fog from the reported visibility (Koschmieder: extinction ~3/visibility) above the clear-day haze, in sky.js's units (0.0045/m at 1)
  const fog = Math.max(
    code === 45 || code === 48 ? 0.85 : 0,
    Math.min(1, Math.max(0, (3 / Math.max(vis, 200) - 0.0003) / 0.0045)),
  );
  const rain = Math.max(
    RAIN[code] ?? 0,
    c.precipitation > 0 ? Math.min(1, 0.2 + c.precipitation / 4) : 0,
  );
  const snow = [71, 73, 75, 77, 85, 86].includes(code);
  return {
    cloud: (c.cloud_cover ?? 40) / 100,
    fog,
    rain,
    snow,
    wind: c.wind_speed_10m ?? 0,
    windDir: c.wind_direction_10m ?? 270,
    name: NAMES[code] ?? `Code ${code}`,
    temp: c.temperature_2m,
  };
}

// ---------------------------------------------------------------- rain
function createRain(scene, U) {
  const N = 7000,
    seed = new Float32Array(N * 2 * 4),
    end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const s = [Math.random(), Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 2; k++) {
      seed.set(s, (i * 2 + k) * 4);
      end[i * 2 + k] = k;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3),
  ); // unused; three wants it
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setAttribute("aEnd", new THREE.BufferAttribute(end, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uTime: U.uTime,
      uRain: { value: 0 },
      uSnow: { value: 0 },
      uWind: { value: new THREE.Vector2() },
      uCol: { value: new THREE.Color() },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; attribute float aEnd; uniform float uTime, uRain, uSnow; uniform vec2 uWind; varying float vA;
      const vec3 BOX = vec3(44.0, 26.0, 44.0);
      void main(){
        if (aSeed.w > uRain) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; return; } // only uRain's share of the drops fall
        vec3 vel = mix(vec3(uWind.x, -9.0 - aSeed.w * 2.0, uWind.y), vec3(uWind.x * 0.28, -1.2 - aSeed.w * 0.8, uWind.y * 0.28), uSnow);
        vec3 p = aSeed.xyz * BOX + vel * uTime;
        p = mod(p - cameraPosition + BOX * 0.5, BOX) - BOX * 0.5 + cameraPosition; // wrapped round the camera
        p -= vel * mix(0.055, 0.025, uSnow) * aEnd;
        float d = length(p - cameraPosition);
        vA = smoothstep(0.6, 2.5, d) * (1.0 - smoothstep(12.0, 21.0, d)) * (0.55 + 0.45 * aEnd);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `uniform vec3 uCol; varying float vA; void main(){ gl_FragColor = vec4(uCol, vA * 0.42); }`,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.LineSegments(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.visible = false;
  mesh.name = "rain";
  scene.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------- controller
export function createLive({ day, scene, U, timeOn = true, weatherOn = true }) {
  const store = {
    get: (k) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem(k, v);
      } catch {}
    },
  };
  const st = {
    time: timeOn,
    weather: weatherOn, // Ottawa time and weather (?t= in the URL pins a test hour)
    target: null,
    data: null,
    fetchedAt: 0,
    error: null,
  };
  const rain = createRain(scene, U),
    wx = day.weather;
  let rainNow = 0,
    lastTick = performance.now(),
    listeners = [];

  const fetchWeather = async () => {
    st.fetchedAt = Date.now();
    try {
      const r = await fetch(URL_WX, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      st.data = readWeather(j.current);
      st.data.at = j.current.time;
      st.error = null;
      st.target = st.data;
    } catch (e) {
      st.error = String(e.message ?? e);
    }
    for (const f of listeners) f();
  };

  const tick = () => {
    // ~once a second
    const now = performance.now(),
      dt = Math.min((now - lastTick) / 1000, 5);
    lastTick = now;
    if (st.weather && Date.now() - st.fetchedAt > REFRESH) fetchWeather();
    // ease toward the target (or back to the art-directed sky when off)
    const k = 1 - Math.exp((-dt * 3) / EASE),
      want = st.weather && st.target;
    wx.on += ((want ? 1 : 0) - wx.on) * k;
    if (want)
      for (const p of ["cloud", "fog", "rain"])
        wx[p] += (st.target[p] - wx[p]) * k;
    if (wx.on < 0.002 && !want) wx.on = 0;
    rainNow = wx.rain * wx.on;
    const u = rain.material.uniforms;
    u.uRain.value = rainNow;
    u.uSnow.value = want?.snow ? 1 : 0;
    rain.visible = rainNow > 0.01;
    if (want) {
      const a = (st.target.windDir + 180) * D2R,
        s = Math.min(st.target.wind, 10) * 0.6;
      u.uWind.value.set(Math.sin(a) * s, -Math.cos(a) * s);
    } // blowing toward; +z south
    const P = day.palette;
    u.uCol.value.copy(P.horizon).lerp(P.sun, 0.3).multiplyScalar(0.95);
    if (st.time) day.set(modelHour());
    else day.reweather();
  };
  tick();
  const timer = setInterval(tick, 1000);
  addEventListener("visibilitychange", () => {
    if (!document.hidden) tick();
  });

  const api = {
    get time() {
      return st.time;
    },
    set time(on) {
      st.time = !!on;
      store.set("triton.liveTime", on ? "1" : "0");
      tick();
    },
    get weather() {
      return st.weather;
    },
    set weather(on) {
      st.weather = !!on;
      store.set("triton.liveWeather", on ? "1" : "0");
      if (on && !st.data) st.fetchedAt = 0;
      tick();
    },
    clockLabel: () => hhmm(ottawaNow().hour),
    realHour: () => ottawaNow().hour,
    status() {
      if (!st.weather) return "Weather: art-directed sky";
      if (st.error && !st.data) return `Weather: unavailable (${st.error})`;
      if (!st.data) return "Weather: fetching…";
      const d = st.data;
      return `Ottawa now: ${d.name}, ${Math.round(d.cloud * 100)}% cloud${d.temp != null ? `, ${Math.round(d.temp)}°C` : ""}`;
    },
    onChange(f) {
      listeners.push(f);
    },
    refresh: () => {
      st.fetchedAt = 0;
      tick();
    },
    // console: force a look (stops following the feed until refresh): triton.live.force({ cloud: 1, rain: 0.7, fog: 0.2 })
    force(w) {
      st.weather = true;
      st.target = {
        cloud: 0.4,
        fog: 0,
        rain: 0,
        wind: 2,
        windDir: 270,
        name: "Forced",
        ...w,
      };
      st.data = st.target;
      st.fetchedAt = Date.now();
      wx.on = 1;
      Object.assign(wx, {
        cloud: st.target.cloud,
        fog: st.target.fog,
        rain: st.target.rain,
      });
      tick();
    },
    get data() {
      return st.data;
    },
    sunTimes: () => sunTimes(ottawaNow()),
    model: MODEL,
    modelHour,
    rain,
    dispose() {
      clearInterval(timer);
      scene.remove(rain);
      rain.geometry.dispose();
      rain.material.dispose();
    },
  };
  return api;
}
