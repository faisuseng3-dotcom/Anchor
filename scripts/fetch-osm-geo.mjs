#!/usr/bin/env node
// Skriver src/venue-geo.json ur OpenStreetMap (Overpass): dörren per ställe och hållplats-/taxipunkter som kömätningen
// ska strunta i (docs/KOMATNING.md). Kör efter varje ändring i VENUES och committa filen:
//   node scripts/fetch-osm-geo.mjs
import { writeFileSync } from 'node:fs';
import { VENUES } from '../tests/harness.js';

const DOOR_M = 25;
const EXCLUDE_M = 60;
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

function meters(aLat, aLng, bLat, bLng) {
  var R = 6371000, r = Math.PI / 180;
  var dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  var h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const round6 = (x) => Math.round(x * 1e6) / 1e6;

// En enda bbox-fråga över alla ställen (plus marginal) i stället för 282 around-frågor: snällare mot Overpass.
const pad = 0.002;
const lats = VENUES.map((v) => v.lat), lngs = VENUES.map((v) => v.lng);
const bbox = [Math.min(...lats) - pad, Math.min(...lngs) - pad, Math.max(...lats) + pad, Math.max(...lngs) + pad].join(',');
const query = '[out:json][timeout:120];(' +
  'node["entrance"~"^(main|yes)$"](' + bbox + ');' +
  'node["highway"="bus_stop"](' + bbox + ');' +
  'node["public_transport"="platform"](' + bbox + ');' +
  'node["amenity"="taxi"](' + bbox + ');' +
  ');out body;';

async function overpass() {
  for (const url of ENDPOINTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'qbar-fetch-osm-geo' } });
        if (res.ok) return (await res.json()).elements;
        console.error(url + ' svarade ' + res.status);
      } catch (e) { console.error(url + ': ' + e.message); }
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
    }
  }
  throw new Error('Overpass svarade inte');
}

const nodes = await overpass();
if (!nodes.length) throw new Error('Overpass gav noll noder: fel server eller fel bbox');
const entrances = nodes.filter((n) => /^(main|yes)$/.test(n.tags.entrance || ''));
const stops = nodes.filter((n) => n.tags.highway === 'bus_stop' || n.tags.public_transport === 'platform' || n.tags.amenity === 'taxi');

const doors = {};
for (const v of VENUES) {
  const near = entrances.filter((n) => meters(v.lat, v.lng, n.lat, n.lon) <= DOOR_M);
  // Flera ingångar inom 25 m (t.ex. ett hus med flera portar) går inte att knyta till stället: hellre ingen dörr.
  if (near.length === 1) doors[v.id] = [round6(near[0].lat), round6(near[0].lon)];
}

const seen = new Set();
const exclude = [];
for (const n of stops) {
  if (!VENUES.some((v) => meters(v.lat, v.lng, n.lat, n.lon) <= EXCLUDE_M)) continue;
  const p = [round6(n.lat), round6(n.lon)];
  if (seen.has(p.join())) continue;
  seen.add(p.join());
  exclude.push(p);
}
exclude.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

const byId = new Map(VENUES.map((v) => [v.id, v]));
const sortedDoors = {};
for (const id of Object.keys(doors).sort()) {
  const v = byId.get(id);
  if (!v) throw new Error('Dörr för okänt ställe ' + id);
  // Avrundningen till 6 decimaler flyttar punkten ~0,1 m; kolla mot den avrundade punkten som faktiskt skrivs.
  if (meters(v.lat, v.lng, doors[id][0], doors[id][1]) > DOOR_M + 0.2) throw new Error('Dörren för ' + id + ' ligger för långt bort');
  sortedDoors[id] = doors[id];
}

// En post per rad: diffen visar exakt vilka dörrar och punkter som ändrats.
const doorLines = Object.entries(sortedDoors).map(([id, p]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(p));
writeFileSync(new URL('../src/venue-geo.json', import.meta.url), '{\n  "doors": {\n' + doorLines.join(',\n') +
  '\n  },\n  "exclude": [\n' + exclude.map((p) => '    ' + JSON.stringify(p)).join(',\n') + '\n  ]\n}\n');
console.log(Object.keys(sortedDoors).length + ' av ' + VENUES.length + ' ställen med dörr, ' + exclude.length + ' undantagspunkter');
