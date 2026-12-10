import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { feature } from "topojson-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const topoPath = path.join(rootDir, "node_modules/world-atlas/countries-110m.json");
const outPath = path.join(rootDir, "src/data/worldCountries.json");

// Natural Earth I projection (Tom Patterson, 2011) — exact polynomial coefficients
// Produces gentle curved meridians and balanced continents with zero external runtime deps.
const A0 = 0.8707, A1 = -0.131979, A2 = -0.013791, A3 = 0.003971, A4 = -0.001529;
const B0 = 1.007226, B1 = 0.015085, B2 = -0.044475, B3 = 0.028874, B4 = -0.005916;

const MAP_W = 1000;
const MAP_H = 480;
// Crop Antarctica (lat < -58) so populated world fills the 1000x480 canvas cleanly
const LAT_MIN = -58;
const LAT_MAX = 83;

function rawProject(lonDeg, latDeg) {
  const lam = (lonDeg * Math.PI) / 180;
  const phi = (Math.max(LAT_MIN, Math.min(LAT_MAX, latDeg)) * Math.PI) / 180;
  const p2 = phi * phi;
  const p4 = p2 * p2;
  const x = lam * (A0 + p2 * (A1 + p2 * (A2 + p4 * (A3 + p2 * A4))));
  const y = phi * (B0 + p2 * (B1 + p4 * (B2 + p2 * (B3 + p2 * B4))));
  return [x, y];
}

const [, rawYMax] = rawProject(0, LAT_MAX);
const [, rawYMin] = rawProject(0, LAT_MIN);
const [rawXMax] = rawProject(180, 0);
const SCALE_X = (MAP_W - 24) / (2 * rawXMax);
const SCALE_Y = (MAP_H - 20) / (rawYMax - rawYMin);
const SCALE = Math.min(SCALE_X, SCALE_Y);
const X_OFFSET = MAP_W / 2;
const Y_OFFSET = 10 + rawYMax * SCALE;

function project(lon, lat) {
  const [rx, ry] = rawProject(lon, lat);
  return [
    Math.round((X_OFFSET + rx * SCALE) * 10) / 10,
    Math.round((Y_OFFSET - ry * SCALE) * 10) / 10,
  ];
}

function ringToSvgPath(ring) {
  if (!ring || ring.length < 3) return "";
  // Split ring into safe segments if consecutive points jump across the antimeridian (|dlon| > 180)
  const segments = [];
  let cur = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const prev = ring[i - 1];
    const pt = ring[i];
    if (Math.abs(pt[0] - prev[0]) > 180) {
      if (cur.length >= 2) segments.push(cur);
      cur = [pt];
    } else {
      cur.push(pt);
    }
  }
  if (cur.length >= 2) segments.push(cur);

  // If ring did not cross the antimeridian, emit closed path
  if (segments.length === 1) {
    const pts = segments[0].map(([lon, lat]) => project(lon, lat));
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i][0] === pts[i - 1][0] && pts[i][1] === pts[i - 1][1]) continue;
      d += `L${pts[i][0]},${pts[i][1]}`;
    }
    return d + "Z";
  }

  // Crossed antimeridian (e.g. Chukotka / Fiji): close each side cleanly along its own boundary
  return segments
    .filter((seg) => seg.length >= 3)
    .map((seg) => {
      const pts = seg.map(([lon, lat]) => project(lon, lat));
      let d = `M${pts[0][0]},${pts[0][1]}`;
      for (let i = 1; i < pts.length; i++) {
        if (pts[i][0] === pts[i - 1][0] && pts[i][1] === pts[i - 1][1]) continue;
        d += `L${pts[i][0]},${pts[i][1]}`;
      }
      return d + "Z";
    })
    .join("");
}

function geomToPath(geom) {
  if (!geom) return "";
  if (geom.type === "Polygon") {
    return geom.coordinates.map(ringToSvgPath).filter(Boolean).join("");
  }
  if (geom.type === "MultiPolygon") {
    return geom.coordinates
      .flatMap((poly) => poly.map(ringToSvgPath))
      .filter(Boolean)
      .join("");
  }
  return "";
}

const topo = JSON.parse(fs.readFileSync(topoPath, "utf8"));
const geo = feature(topo, topo.objects.countries);

const countries = [];
for (const f of geo.features) {
  const id = String(f.id ?? "").padStart(3, "0");
  // Exclude Antarctica (010)
  if (id === "010") continue;
  const name = f.properties?.name || "";
  const d = geomToPath(f.geometry);
  if (!d) continue;
  countries.push({ id, name, d });
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify({ width: MAP_W, height: MAP_H, countries }));
const bytes = fs.statSync(outPath).size;
console.log(
  `Generated ${countries.length} countries -> ${outPath} (${(bytes / 1024).toFixed(1)} KB)`
);
console.log("Sample projected coordinates:");
for (const [label, lon, lat] of [
  ["HK", 114.17, 22.32],
  ["TW", 121.56, 25.03],
  ["SG", 103.82, 1.35],
  ["JP", 139.69, 35.69],
  ["US", -98.58, 39.83],
  ["GB", -0.12, 51.51],
  ["DE", 8.68, 50.11],
  ["AU", 151.21, -33.87],
]) {
  console.log(`  ${label}: ${JSON.stringify(project(lon, lat))}`);
}
