// Notistexten för en ny rapport. Ren funktion utan Deno eller nätverk, så att den går att testa i Node
// (tests/notify.test.js). Intervallen är desamma som AHEAD_BUCKETS i src/main.js; testet larmar om de glider isär.
import { VENUE_NAMES } from './venue-names.js';

const AHEAD_TEXT = [
  [60, 'Över 50 personer i kö'],
  [37, '25–50 personer i kö'],
  [17, '10–25 personer i kö'],
  [5, '1–10 personer i kö'],
  [0, 'Ingen kö just nu']
];

// r: raden ur reports. sessionStartedAt: första rapporten i samma kö-session (bara för 'entered'). prevStatus:
// queue_status i förra kömätningen från stället (senaste 45 min), eller null.
// null = ingen notis: uppföljningar, rapporter utan antal, okända ställen och "inne" som inte går att mäta.
// renotify: surra bara när kön bytt status. Annars ersätts förra notisen tyst (samma tag); är den redan borttagen
// visas den nya som vanligt. Förut surrade ett populärt ställe vid varje rapport, och då stängde folk av notiserna.
export function notificationFor(r, sessionStartedAt, prevStatus) {
  const name = r && VENUE_NAMES[r.venue_id];
  if (!name) return null;
  const base = { title: name, tag: 'venue-' + r.venue_id, url: '/?venue=' + encodeURIComponent(r.venue_id) };
  if (r.report_type === 'entered') {
    if (!sessionStartedAt) return null;
    const mins = Math.round((new Date(r.created_at) - new Date(sessionStartedAt)) / 60000);
    return mins >= 1 ? { ...base, renotify: false, body: 'Någon kom in efter ' + mins + ' min i kön' } : null;
  }
  if (r.report_type !== 'initial' || typeof r.people_ahead !== 'number' || r.people_ahead < 0) return null;
  const text = AHEAD_TEXT.find(([mid]) => r.people_ahead >= mid)[1];
  return { ...base, renotify: prevStatus !== r.queue_status, body: r.people_ahead > 0 && r.queue_status === 'long' ? text + ' · lång kö' : text };
}

// "Säg till när kön är kort": notisen bara när kön BLIR kort eller försvinner, dvs. kömätningen säger short/none och
// förra mätningen (prevStatus, samma som ovan) inte gjorde det. Okänd förra status räknas som ett byte. null = ingen notis.
export function shortAlertFor(r, prevStatus) {
  const calm = (s) => s === 'short' || s === 'none';
  if (r?.report_type !== 'initial' || !calm(r.queue_status) || calm(prevStatus)) return null;
  const n = notificationFor(r, null, prevStatus);
  return n && { ...n, renotify: true, body: r.queue_status === 'none' || r.people_ahead === 0 ? 'Ingen kö just nu' : 'Kort kö nu · ' + n.body };
}
