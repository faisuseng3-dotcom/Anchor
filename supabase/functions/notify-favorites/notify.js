// Notistexten för en ny rapport. Ren funktion utan Deno eller nätverk, så att den går att testa i Node
// (tests/notify.test.js). Intervallen är desamma som AHEAD_BUCKETS i src/main.js; testet larmar om de glider isär.
import { VENUE_NAMES } from './venue-names.js';

// Nedre gränsen i varje intervall (AHEAD_BUCKETS.from, qbar_bucket): bedömningens ahead är en median, inte en knapp.
const AHEAD_TEXT = [
  [50, 'Över 50 personer i kö'],
  [25, '25–49 personer i kö'],
  [10, '10–24 personer i kö'],
  [1, '1–9 personer i kö'],
  [0, 'Ingen kö just nu']
];

// r: raden ur reports. sessionStartedAt: första rapporten i samma kö-session (bara för 'entered').
// est: qbar_notify_estimate vid rapportens tid, samma bedömning som appen visar ({ ahead, confirmed, wait_text, status,
// prev_status }). prev_status är bedömningens status strax före rapporten ('few' = obekräftad, null = ingen data).
// Notisen säger aldrig mer än appen: obekräftat ger appens text ("10–24 i kö", "Oklart läge"), aldrig minuter eller status.
// null = ingen notis: uppföljningar, rapporter utan antal, okända ställen, ingen bedömning och "inne" som inte går att mäta.
// renotify: surra bara när bedömningens status bytts. Annars ersätts förra notisen tyst (samma tag); är den redan
// borttagen visas den nya som vanligt. Förut surrade ett populärt ställe vid varje rapport, och då stängde folk av notiserna.
export function notificationFor(r, sessionStartedAt, est) {
  const name = r && VENUE_NAMES[r.venue_id];
  if (!name) return null;
  const base = { title: name, tag: 'venue-' + r.venue_id, url: '/?venue=' + encodeURIComponent(r.venue_id) };
  if (r.report_type === 'entered') {
    if (!sessionStartedAt) return null;
    const mins = Math.round((new Date(r.created_at) - new Date(sessionStartedAt)) / 60000);
    return mins >= 1 ? { ...base, renotify: false, body: 'Någon kom in efter ' + mins + ' min i kön' } : null;
  }
  if (r.report_type !== 'initial' || typeof r.people_ahead !== 'number' || r.people_ahead < 0) return null;
  if (typeof est?.ahead !== 'number') return null;
  const renotify = est.prev_status !== est.status;
  if (!est.confirmed) return { ...base, renotify, body: est.wait_text };
  if (est.status === 'none') return { ...base, renotify, body: 'Ingen kö just nu' };
  const text = AHEAD_TEXT.find(([from]) => est.ahead >= from)[1];
  // Utan mätt takt är wait_text antalet ("25–49 i kö"), som redan står i text: inga minuter då, som i appen.
  const wait = / i kö$/.test(est.wait_text) ? '' : ' · ' + est.wait_text;
  return { ...base, renotify, body: text + wait + (est.status === 'long' && est.wait_text !== 'Fullt' ? ' · lång kö' : '') };
}

// "Säg till när kön är kort": notisen bara när appens bekräftade bedömning BLIR kort eller ingen kö, dvs. status
// short/none nu och inte strax före. Obekräftat eller okänt före räknas som ett byte. null = ingen notis.
export function shortAlertFor(r, est) {
  const calm = (s) => s === 'short' || s === 'none';
  if (r?.report_type !== 'initial' || !est?.confirmed || !calm(est.status) || calm(est.prev_status)) return null;
  const n = notificationFor(r, null, est);
  return n && { ...n, renotify: true, body: est.status === 'none' ? n.body : 'Kort kö nu · ' + n.body };
}
