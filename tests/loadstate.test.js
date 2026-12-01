// Färskhetsradens text måste kunna skilja tre lägen åt: vi nådde inte servern,
// Stockholm är tyst, eller här är datan.
//
// Buggen som de här testerna skyddar mot: exsumText tittade bara på d.total, så ett
// serverfel (0 rapporter inlästa) gav exakt samma mening som en lugn kväll —
// "Inga rapporter än — bli först att rapportera". Appen påstod att Stockholm var tomt
// när den i själva verket inte visste någonting.
//
// exsumText tar `state` som argument just därför att den då är ren och testbar utan DOM.
// Görs den om till att läsa en global variabel går den inte längre att testa här.

import { describe, it, expect } from 'vitest';
import { exsumText } from './harness.js';

const DATA = { fresh: 17, lastTs: Date.now() - 3 * 60000, total: 42 };
const TOMT = { fresh: 0, lastTs: null, total: 0 };

describe('exsumText — de tre lägena hålls åtskilda', () => {
  it('serverfel säger att kontakten saknas, inte att det är tomt', () => {
    const text = exsumText(TOMT, 'error');
    expect(text).toContain('ingen kontakt');
    expect(text).not.toContain('Inga rapporter');
    expect(text).not.toContain('bli först');
  });

  it('tom databas säger att det är tomt, utan uppmaning', () => {
    expect(exsumText(TOMT, 'ok')).toBe('Inga rapporter än de senaste 45 minuterna.');
  });

  it('serverfel och tom databas ger ALDRIG samma text', () => {
    // Det här var själva buggen.
    expect(exsumText(TOMT, 'error')).not.toBe(exsumText(TOMT, 'ok'));
  });

  it('med data visas färskheten', () => {
    // Hårda mellanslag i "för 3 min sedan", så att "sedan" inte hamnar ensamt på en rad.
    expect(exsumText(DATA, 'ok')).toBe('17 ställen rapporterade senaste 45 min · senast för\u00a03\u00a0min\u00a0sedan');
  });
});

describe('exsumText — fel med data kvar i minnet', () => {
  it('varnar att siffrorna kan vara gamla i stället för att dölja dem', () => {
    const text = exsumText(DATA, 'error');
    expect(text).toContain('ingen kontakt');
    expect(text).toContain('kan vara gamla');
  });

  it('skiljer fel-med-data från fel-utan-data', () => {
    expect(exsumText(DATA, 'error')).not.toBe(exsumText(TOMT, 'error'));
  });

  it('visar aldrig en färskhetssiffra när kontakten är bruten', () => {
    // "17 ställen rapporterade" vore en lögn när vi inte nått servern.
    expect(exsumText(DATA, 'error')).not.toContain('17 ställen');
  });
});

describe('exsumText — laddning', () => {
  it('säger att hämtningen pågår, inte att det är tomt', () => {
    const text = exsumText(TOMT, 'loading');
    expect(text).toBe('Hämtar rapporter…');
    expect(text).not.toContain('Inga rapporter');
  });
});

describe('exsumText — alla fyra lägen är unika', () => {
  it('ger fyra olika meningar', () => {
    const texter = [
      exsumText(TOMT, 'loading'),
      exsumText(TOMT, 'error'),
      exsumText(DATA, 'error'),
      exsumText(TOMT, 'ok'),
      exsumText(DATA, 'ok')
    ];
    expect(new Set(texter).size).toBe(5);
  });
});
