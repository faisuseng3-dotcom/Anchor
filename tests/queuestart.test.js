// queueStartFor — när kön brukar börja en viss kväll ("Brukar få kö runt 23:30 på fredagar").
// Reglerna: första halvtimmen där kön var minst medellång i minst hälften av kvällarna med mätningar då (och minst två),
// minst 3 kvällar med mätningar den veckodagen, natten hör till dagen den började.

import { describe, it, expect } from 'vitest';
import { queueStartFor } from './harness.js';

const FRI = 4; // 0 = måndag, som nightIndex
// Fredagar före testklockans fredag 2026-10-16. Spy Bar har långsam dörr: 37 framför är lång kö, 5 kort.
const FRIDAYS = [9, 2, -5, -12]; // oktoberdagar; negativa rullar bakåt in i september
const row = (day, h, m, ahead) => ({ venue_id: 'spy-bar', people_ahead: ahead, created_at: new Date(2026, 9, day, h, m).toISOString() });

describe('queueStartFor', () => {
  it('ger null med färre än tre kvällar', () => {
    const rows = FRIDAYS.slice(0, 2).map((d) => row(d, 23, 35, 37));
    expect(queueStartFor('spy-bar', FRI, rows)).toBeNull();
  });

  it('ger 23:30 när kön började då tre fredagar', () => {
    const rows = FRIDAYS.slice(0, 3).flatMap((d) => [row(d, 22, 10, 5), row(d, 23, 40, 37)]);
    expect(queueStartFor('spy-bar', FRI, rows)).toBe('23:30');
  });

  it('ger null när kön bara fanns en av fyra fredagar', () => {
    const rows = FRIDAYS.map((d, i) => row(d, 23, 35, i === 0 ? 37 : 5));
    expect(queueStartFor('spy-bar', FRI, rows)).toBeNull();
  });

  it('räknar lördag 00:30 till fredagen', () => {
    const rows = FRIDAYS.slice(0, 3).flatMap((d) => [row(d, 23, 10, 5), row(d + 1, 0, 40, 37)]);
    expect(queueStartFor('spy-bar', FRI, rows)).toBe('00:30');
    expect(queueStartFor('spy-bar', FRI + 1, rows)).toBeNull();
  });

  it('ger null när historiken är tom', () => {
    expect(queueStartFor('spy-bar', FRI, [])).toBeNull();
  });
});
