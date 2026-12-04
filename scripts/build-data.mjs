// Converts raw GeoNames + Natural Earth files into compact JSON for the app.
// Usage: node scripts/build-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const raw = join(root, 'data', 'raw');
const out = join(root, 'public', 'data');

// ---- Cities (GeoNames cities15000: population > 15,000) ----
const lines = readFileSync(join(raw, 'cities15000.txt'), 'utf8').split('\n');
const cities = [];
for (const line of lines) {
  if (!line) continue;
  const f = line.split('\t');
  // 1 name, 4 lat, 5 lon, 8 country code, 14 population
  cities.push([
    f[1],
    f[8],
    Math.round(+f[4] * 1e4) / 1e4,
    Math.round(+f[5] * 1e4) / 1e4,
    +f[14] || 0,
  ]);
}
cities.sort((a, b) => b[4] - a[4]);
writeFileSync(join(out, 'cities.json'), JSON.stringify(cities));
console.log(`cities: ${cities.length}`);

// ---- Countries (Natural Earth 110m) ----
const geo = JSON.parse(readFileSync(join(raw, 'countries.geojson'), 'utf8'));
const round = (c) => [Math.round(c[0] * 1e3) / 1e3, Math.round(c[1] * 1e3) / 1e3];
const features = geo.features.map((ft) => {
  const p = ft.properties;
  const g = ft.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return {
    type: 'Feature',
    properties: {
      name: p.NAME,
      iso: p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2,
      continent: p.CONTINENT,
    },
    geometry: {
      type: 'MultiPolygon',
      coordinates: polys.map((poly) => poly.map((ring) => ring.map(round))),
    },
  };
});
writeFileSync(
  join(out, 'countries.json'),
  JSON.stringify({ type: 'FeatureCollection', features })
);
console.log(`countries: ${features.length}`);
