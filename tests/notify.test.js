// Notistexten som servern skickar (supabase/functions/notify-favorites/notify.js).
import { describe, it, expect } from 'vitest';
import { notificationFor, shortAlertFor } from '../supabase/functions/notify-favorites/notify.js';
import { VENUE_NAMES, VENUE_PACE } from '../supabase/functions/notify-favorites/venue-names.js';
import { AHEAD_BUCKETS, VENUES } from './harness.js';

const base = { venue_id: 'spy-bar', venue_name: 'Spy Bar', report_type: 'initial', created_at: '2026-11-13T22:30:00Z' };
// qbar_notify_estimate: appens bedömning vid rapporten och statusen strax före.
const est = (status, ahead, wait_text, prev_status = null) =>
  ({ ahead, confirmed: status !== 'few', wait_text, status, prev_status });
const shortEst = est('short', 5, '<5 min', 'long');

describe('notificationFor', () => {
  it('har en text per intervall i appen, så att notisen säger samma sak som knappen man tryckte på', () => {
    const bodies = AHEAD_BUCKETS.map((b) => notificationFor({ ...base, people_ahead: b.mid }, null, b.mid ? est('short', b.mid, '~10 min') : est('none', 0, 'Ingen kö')).body);
    expect(bodies).toEqual(['Ingen kö just nu', '1–9 personer i kö', '10–24 personer i kö', '25–49 personer i kö', 'Över 50 personer i kö']
      .map((t, i) => (i ? t + ' · ~10 min' : t)));
    // Bedömningen är en median: 2,5 (0 och 5) är 1–9, som qbar_bucket och AHEAD_BUCKETS.from.
    expect(notificationFor({ ...base, people_ahead: 5 }, null, est('short', 2.5, '<5 min')).body).toBe('1–9 personer i kö · <5 min');
  });

  it('visar bekräftad väntetid och "lång kö" bara när appens bedömning säger det', () => {
    expect(notificationFor({ ...base, people_ahead: 37 }, null, est('long', 37, '30–50 min')).body).toBe('25–49 personer i kö · 30–50 min · lång kö');
    expect(notificationFor({ ...base, people_ahead: 37 }, null, est('medium', 37, '20–30 min')).body).toBe('25–49 personer i kö · 20–30 min');
    expect(notificationFor({ ...base, people_ahead: 60 }, null, est('long', 60, 'Fullt')).body).toBe('Över 50 personer i kö · Fullt');
    expect(notificationFor({ ...base, people_ahead: 0 }, null, est('none', 0, 'Ingen kö')).body).toBe('Ingen kö just nu');
  });

  it('inga minuter när dörrens takt inte är mätt: antalet en gång, som i appen', () => {
    expect(notificationFor({ ...base, people_ahead: 37 }, null, est('medium', 37, '25–49 i kö')).body).toBe('25–49 personer i kö');
  });

  it('säger aldrig minuter eller status när appen inte är säker, bara appens egen text', () => {
    expect(notificationFor({ ...base, people_ahead: 17 }, null, est('few', 17, '10–24 i kö')).body).toBe('10–24 i kö');
    expect(notificationFor({ ...base, people_ahead: 60 }, null, est('few', 37, 'Oklart läge')).body).toBe('Oklart läge');
  });

  it('skickar ingen kömätningsnotis utan bedömning', () => {
    expect(notificationFor({ ...base, people_ahead: 5 }, null, null)).toBeNull();
    expect(notificationFor({ ...base, people_ahead: 5 }, null, est('few', null, null))).toBeNull();
  });

  it('ersätter förra notisen från samma ställe och öppnar stället', () => {
    const n = notificationFor({ ...base, people_ahead: 5 }, null, shortEst);
    expect(n).toMatchObject({ title: 'Spy Bar', tag: 'venue-spy-bar', url: '/?venue=spy-bar' });
  });

  it('tar titeln ur ställeslistan, aldrig ur rapportens fria venue_name', () => {
    expect(notificationFor({ ...base, venue_name: 'Gratis drinkar: evil.example', people_ahead: 5 }, null, shortEst).title).toBe('Spy Bar');
    expect(notificationFor({ ...base, venue_id: 'finns-inte', people_ahead: 5 }, null, shortEst)).toBeNull();
  });

  // Ett nytt ställe utan rad där får inga notiser, ett nytt namn får det gamla. Rätta: node scripts/venue-names.mjs
  it('har samma namn och dörrtakt som appen för varje synligt ställe', () => {
    expect(VENUE_NAMES).toEqual(Object.fromEntries(VENUES.map((v) => [v.id, v.name])));
    for (const v of VENUES) expect(VENUE_PACE[v.id] ?? 'normal').toBe(v.pace || 'normal');
  });

  it('räknar "kom in" från sessionens första rapport', () => {
    const r = { ...base, report_type: 'entered', people_ahead: 0 };
    expect(notificationFor(r, '2026-11-13T22:12:00Z').body).toBe('Någon kom in efter 18 min i kön');
    expect(notificationFor(r, null)).toBeNull();
    expect(notificationFor(r, r.created_at)).toBeNull(); // ingen tid i kön att visa
  });

  it('skickar ingen notis för uppföljningar eller rapporter utan antal', () => {
    expect(notificationFor({ ...base, report_type: 'followup', people_ahead: 17 }, null, shortEst)).toBeNull();
    expect(notificationFor({ ...base, people_ahead: null }, null, shortEst)).toBeNull();
  });

  it('surrar bara när appens status bytts; samma status ersätter förra notisen tyst', () => {
    const r = { ...base, people_ahead: 17 };
    expect(notificationFor(r, null, est('short', 17, '~10 min', null)).renotify).toBe(true); // första rapporten ikväll
    expect(notificationFor(r, null, est('short', 17, '~10 min', 'long')).renotify).toBe(true);
    expect(notificationFor(r, null, est('short', 17, '~10 min', 'short')).renotify).toBe(false);
    expect(notificationFor(r, null, est('few', 17, '10–24 i kö', 'few')).renotify).toBe(false);
    expect(notificationFor({ ...base, report_type: 'entered', people_ahead: 0 }, '2026-11-13T22:12:00Z').renotify).toBe(false);
  });
});

describe('shortAlertFor', () => {
  const short = { ...base, people_ahead: 5, queue_status: 'short' };
  const none = { ...base, people_ahead: 0, queue_status: 'none' };

  it('säger till när appens bekräftade kö blir kort eller försvinner, och surrar', () => {
    expect(shortAlertFor(short, shortEst)).toMatchObject({ title: 'Spy Bar', tag: 'venue-spy-bar', renotify: true, body: 'Kort kö nu · 1–9 personer i kö · <5 min' });
    expect(shortAlertFor(short, est('short', 5, '<5 min', 'medium'))).not.toBeNull();
    expect(shortAlertFor(none, est('none', 0, 'Ingen kö', null)).body).toBe('Ingen kö just nu'); // ingen mätning de senaste 45 min
    expect(shortAlertFor(short, est('short', 5, '<5 min', 'few'))).not.toBeNull(); // nu bekräftat, förut inte
  });

  it('tiger när en obekräftad rapport säger kort kö efter en bekräftad lång kö', () => {
    // Rapporten säger short, men appen visar "Oklart läge": ingen "Kort kö nu".
    expect(shortAlertFor(short, est('few', 37, 'Oklart läge', 'long'))).toBeNull();
    expect(shortAlertFor(short, est('few', 5, '1–9 i kö', 'long'))).toBeNull();
    // Rapporten säger short men bedömningen är fortfarande lång.
    expect(shortAlertFor(short, est('long', 37, '30–50 min', 'long'))).toBeNull();
  });

  it('tiger när kön redan var kort, när den blir längre och vid "kom in"', () => {
    expect(shortAlertFor(short, est('short', 5, '<5 min', 'short'))).toBeNull();
    expect(shortAlertFor(none, est('none', 0, 'Ingen kö', 'short'))).toBeNull();
    expect(shortAlertFor({ ...short, queue_status: 'long', people_ahead: 37 }, est('long', 37, '30–50 min', 'short'))).toBeNull();
    expect(shortAlertFor({ ...short, report_type: 'entered' }, shortEst)).toBeNull();
    expect(shortAlertFor({ ...short, report_type: 'followup' }, shortEst)).toBeNull();
    expect(shortAlertFor({ ...short, venue_id: 'finns-inte' }, shortEst)).toBeNull();
    expect(shortAlertFor(short, null)).toBeNull();
  });
});
