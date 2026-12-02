// VENUES-arrayens integritet. Ställena ligger i kod, inte i databasen, och det finns
// ingen validering någonstans — ett fält som glöms eller en koordinat som är fel upptäcks
// i dag först av en användare som står på fel gata.

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { VENUES, HIDDEN_VENUES, PACE_RATE, getVenueById, closingTonight, openingTonight, isClosed, closedText, nextOpeningText } from './harness.js';

const FIELDS = ['id', 'name', 'address', 'area', 'type', 'lat', 'lng', 'closing', 'opening', 'pace'];

describe('VENUES — struktur', () => {
  // Vakt mot trunkering: src/main.js har kapats två gånger av AI-redigeringar.
  // 316 rader (28 handskrivna + 280 från OSM + 15 tillagda för hand − 7 stängda för gott) minus 34 dolda i HIDDEN_VENUES.
  it('innehåller 282 synliga ställen', () => {
    expect(VENUES).toHaveLength(282);
  });

  it('varje dolt id finns som rad och syns inte', () => {
    // Ett felstavat id i HIDDEN_VENUES döljer ingenting, och stället står kvar på kartan.
    const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
    for (const id of Object.keys(HIDDEN_VENUES)) {
      expect(src, `${id} finns inte i VENUES`).toContain(`{ id: '${id}',`);
      expect(getVenueById(id), `${id} syns fortfarande`).toBeUndefined();
    }
  });

  it('varje id är unikt', () => {
    const ids = VENUES.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('varje ställe har alla tio fält', () => {
    for (const v of VENUES) {
      for (const f of FIELDS) {
        expect(v[f], `${v.id} saknar ${f}`).toBeDefined();
      }
    }
  });

  it('id är gemena med bindestreck — de hamnar i onclick-attribut', () => {
    for (const v of VENUES) {
      expect(v.id, `${v.id} har tecken som inte hör i ett HTML-attribut`).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it('getVenueById hittar varje ställe', () => {
    for (const v of VENUES) expect(getVenueById(v.id)).toBe(v);
  });

  it('getVenueById ger undefined för okänt id', () => {
    expect(getVenueById('finns-inte')).toBeUndefined();
  });
});

describe('VENUES — fältvärden', () => {
  it('type är bar eller klubb', () => {
    for (const v of VENUES) expect(['bar', 'klubb']).toContain(v.type);
  });

  it('pace finns i PACE_RATE', () => {
    for (const v of VENUES) {
      expect(Object.keys(PACE_RATE), `${v.id} har pace "${v.pace}"`).toContain(v.pace);
    }
  });

  it('closing är HH:MM eller null, eller sju sådana (måndag–söndag) där false är stängt hela kvällen', () => {
    // null: OSM saknar öppettider. Hellre ingen "Stängt" än en gissad som visar ett öppet ställe som stängt.
    const ok = (c) => c === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(c);
    for (const v of VENUES) {
      if (!Array.isArray(v.closing)) { expect(ok(v.closing), v.id).toBe(true); continue; }
      expect(v.closing, v.id).toHaveLength(7);
      for (const c of v.closing) expect(c === false || ok(c), `${v.id}: ${c}`).toBe(true);
      expect(new Set(v.closing).size, `${v.id}: samma alla dagar ska skrivas som en tid`).toBeGreaterThan(1);
    }
  });

  it('opening har samma form som closing, och false exakt där closing är false', () => {
    // null: okänd eller oförenlig med closing. Kvällspasset som slutar på closing, aldrig lunchen.
    const ok = (c) => c === null || /^([01]\d|2[0-3]):[0-5]\d$/.test(c);
    const week = (x) => (Array.isArray(x) ? x : Array(7).fill(x));
    for (const v of VENUES) {
      if (Array.isArray(v.opening)) {
        expect(v.opening, v.id).toHaveLength(7);
        expect(new Set(v.opening).size, `${v.id}: samma alla dagar ska skrivas som en tid`).toBeGreaterThan(1);
      } else expect(ok(v.opening), `${v.id}: ${v.opening}`).toBe(true);
      const o = week(v.opening), c = week(v.closing);
      for (let d = 0; d < 7; d++) {
        expect(o[d] === false, `${v.id} dag ${d}: false bara där closing är false`).toBe(c[d] === false);
        expect(o[d] === false || ok(o[d]), `${v.id}: ${o[d]}`).toBe(true);
        if (c[d] === null) expect(o[d], `${v.id} dag ${d}: okänd stängning ger okänd öppning`).toBeNull();
      }
    }
  });

  // closing per veckodag: en fast tid räknas mot den riktiga klockan, så den måste ställas.
  afterEach(() => vi.useRealTimers());
  const club = { closing: [false, false, '05:00', '05:00', '05:00', '05:00', false] }; // onsdag–lördag
  const at = (iso) => vi.useFakeTimers({ now: new Date(iso) });

  it('natten hör till dagen den började: lördag 02:00 är fredagens natt', () => {
    at('2026-10-17T02:00:00+02:00'); // lördag
    expect(closingTonight(club)).toBe('05:00');
    expect(isClosed(club)).toBe(false);
  });

  it('openingTonight väljer samma kväll som closingTonight', () => {
    const v = { closing: [false, false, '01:00', '01:00', '03:00', '03:00', false],
      opening: [false, false, '17:00', '17:00', '16:00', '15:00', false] };
    at('2026-10-17T02:00:00+02:00'); // lördag natt = fredag
    expect(openingTonight(v)).toBe('16:00');
    at('2026-10-17T14:00:00+02:00'); // lördag eftermiddag
    expect(openingTonight(v)).toBe('15:00');
    expect(openingTonight({ closing: '01:00' })).toBeNull(); // utan fältet: okänd
    expect(openingTonight({ closing: '01:00', opening: '17:00' })).toBe('17:00');
  });

  it('en kväll stället inte öppnar är det stängt hela kvällen, även efter midnatt', () => {
    at('2026-10-18T23:00:00+02:00'); // söndag
    expect(isClosed(club)).toBe(true);
    at('2026-10-19T02:00:00+02:00'); // måndag natt = söndagens natt
    expect(isClosed(club)).toBe(true);
  });

  it('en okänd dag är aldrig stängd', () => {
    at('2026-10-16T23:00:00+02:00'); // fredag
    expect(isClosed({ closing: [null, null, null, null, null, '01:00', null] })).toBe(false);
  });

  it('en klubb utan känd stängningstid är stängd dagtid, men inte en bar', () => {
    at('2026-10-14T14:00:00+02:00'); // onsdag
    expect(isClosed({ type: 'klubb', closing: null })).toBe(true);
    expect(isClosed({ type: 'bar', closing: null })).toBe(false);
    at('2026-10-14T23:00:00+02:00');
    expect(isClosed({ type: 'klubb', closing: null })).toBe(false);
  });

  it('före kvällens kända öppning är stället stängt, med tiden', () => {
    const bar = { type: 'bar', closing: '03:00', opening: '17:00' };
    at('2026-10-16T14:00:00+02:00'); // fredag
    expect(isClosed(bar)).toBe(true);
    expect(closedText(bar) + nextOpeningText(bar)).toBe('Öppnar 17:00 · stänger 03:00'); // en rad, inte öppningen två gånger
    at('2026-10-16T18:00:00+02:00');
    expect(isClosed(bar)).toBe(false);
    at('2026-10-17T02:00:00+02:00'); // natten till lördag, fredagens kväll
    expect(isClosed(bar)).toBe(false);
    at('2026-10-17T03:30:00+02:00');
    expect(isClosed(bar)).toBe(true);
    expect(closedText(bar) + nextOpeningText(bar)).toBe('Stängde 03:00 · öppnar 17:00');
  });

  it('öppnar före lunch: öppet från dagens öppning, inte stängt efter gårdagens natt', () => {
    const cafe = { type: 'bar', closing: ['01:00', '01:00', '01:00', '01:00', '02:00', '02:00', '01:00'], opening: '07:30' };
    at('2026-10-17T06:00:00+02:00'); // lördag, före öppning
    expect(isClosed(cafe)).toBe(true);
    expect(nextOpeningText(cafe)).toBe(' · öppnar 07:30');
    at('2026-10-17T10:00:00+02:00');
    expect(isClosed(cafe)).toBe(false);
    expect(closingTonight(cafe)).toBe('02:00'); // lördagens kväll, inte fredagens natt
    expect(isClosed(getVenueById('cadierbaren'))).toBe(false); // öppnar 08:00 på lördagar
  });

  it('okänd öppning: som förut', () => {
    at('2026-10-16T14:00:00+02:00'); // fredag
    expect(isClosed({ type: 'bar', closing: '03:00', opening: null })).toBe(false);
    expect(isClosed({ type: 'klubb', closing: '03:00', opening: null })).toBe(true); // klubb dagtid
    expect(isClosed({ type: 'klubb', closing: '03:00', opening: '13:00' })).toBe(false); // känd öppning gäller
  });

  it('koordinaterna ligger i Stockholms innerstad', () => {
    for (const v of VENUES) {
      expect(v.lat, `${v.id} lat utanför Stockholm`).toBeGreaterThan(59.28);
      expect(v.lat, `${v.id} lat utanför Stockholm`).toBeLessThan(59.38);
      expect(v.lng, `${v.id} lng utanför Stockholm`).toBeGreaterThan(17.95);
      expect(v.lng, `${v.id} lng utanför Stockholm`).toBeLessThan(18.15);
    }
  });

  it('namn och adress är icke-tomma', () => {
    for (const v of VENUES) {
      expect(v.name.trim().length, v.id).toBeGreaterThan(0);
      expect(v.address.trim().length, v.id).toBeGreaterThan(0);
    }
  });
});

describe('VENUES — kartnålar som går att träffa', () => {
  // Täta kvarter (Stureplan, Gamla stan) har ställen några meter isär. Kartan klustrar dem upp till zoom 13;
  // längre in ritas nålarna med icon-allow-overlap. Exakt samma punkt går aldrig att isär med zoom.
  it('inga två ställen delar exakt samma koordinat', () => {
    const points = VENUES.map((v) => `${v.lat},${v.lng}`);
    expect(new Set(points).size).toBe(points.length);
  });
  it('inga två ställen har samma namn', () => {
    const names = VENUES.map((v) => v.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });
});
