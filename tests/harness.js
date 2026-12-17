// Testhjälpare — läser de rena funktionerna ur src/main.js utan att flytta någon kod.
//
// VARFÖR SÅ HÄR: modellfunktionerna har ingen `export` och ligger inne i src/main.js
// tillsammans med all DOM- och Mapbox-kod, som inte kan köras i Node. Den här filen klipper
// ut de block som saknar sidoeffekter och kör dem i en egen miljö.
//
// Det här är TILLFÄLLIG BYGGNADSSTÄLLNING. Syftet är att låsa fast dagens beteende INNAN
// koden flyttas. När modellen senare bor i src/model/ byts den här filen mot vanliga
// import-satser — samma testfall, samma förväntade värden. Går de från grönt till rött har
// flytten ändrat beteendet.
//
// Hjälparen klipper mellan ANKARE (funktions- och variabelnamn), inte radnummer. Flyttas ett
// block fungerar den ändå; byter ett ankare namn kastar den ett tydligt fel.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'src/main.js'), 'utf8');

function between(startAnchor, endAnchor) {
  const a = src.indexOf(startAnchor);
  if (a < 0) throw new Error(`harness: hittade inte ankaret "${startAnchor}" i src/main.js`);
  const b = src.indexOf(endAnchor, a);
  if (b < 0) throw new Error(`harness: hittade inte ankaret "${endAnchor}" efter "${startAnchor}"`);
  return src.slice(a, b);
}

// VENUES-arrayen plus HIDDEN_VENUES och raden som tar bort de dolda — samma lista som appen visar.
const venuesBlock = between('const VENUES = [', '// ── Väntetid = kölängd');

// Väntetidsmodellen: allt mellan takt-konstanterna och den första DOM-beroende funktionen.
const modelBlock = between('var PACE_RATE', 'function getStatusLabel');

// Fuzzy-sökningen. Stoppar före "── Utforska", som rör document.
const searchBlock = between('function _searchNorm', '// ── Utforska');

// Färskhetsradens text. exsumText tar sitt tillstånd som argument just för att vara testbar,
// så den går att nå utan DOM. Stoppar före renderExploreSummary, som rör document.
const exsumBlock = between('function exsumTimeSince', 'function renderExploreSummary');

// "Bäst nu" med sina två hjälpare. computeBestNow läser allReports och window._userPos; båda sätts via
// setTestReports nedan, så testet styr dem utan DOM.
const bestNowBlock = [
  between('function closingTonight', '// A — vad som hänt'),
  between('function distanceKmTo', '// "650 m" under 950 m'),
  between('function computeBestNow', 'function renderExploreVenues')
].join('\n');

// Publikens text: procenten och underlaget ur crowd_mix-summorna.
const crowdBlock = between('function crowdText', 'async function loadCrowd');

// QR/NFC-länkarna och köfrågans notisknappar (docs/KOMATNING.md): rena tolkningar, före sina DOM-beroende grannar.
const queueBlock = [
  between('function parseQueueLink', '// ko: snabbrapporten'),
  between('var QUEUE_ASK_TYPE', 'function startQueueDetect'),
  between('function queueNoticeAction', '// Talar om för telefonen')
].join('\n');

// Beroenden som modellblocket använder men som deklareras utanför det.
const shims = `
  function getVenueById(id) { return VENUES.find(function(v) { return v.id === id; }); }
  var allReports = [];
  var window = { _userPos: null };
  var _onMyWay = null;
  var IS_DEMO = false; // exempelläget (?demo) byter namn i VENUES-blocket; testerna kör appen som den är
  // omw: { venueId: antal på väg } — samma form som on_my_way_counts ger (_omwCounts i modellblocket).
  function setTestReports(reports, pos, omw) { allReports = reports; window._userPos = pos || null; _omwCounts = omw || {}; }
  // Krogens dörräknare och kalibreringen, som loadDoorRates/loadCalibration fyller dem: { venueId: { rate, n } }, { venueId: faktor }.
  function setModelInputs(door, calibration) { _doorRates = door || {}; _calibration = calibration || {}; }
  // Uppmätta köer, som queue_live ger dem: { venueId: { now_n, wait_min, wait_n } }.
  function setQueueLive(q) { _queueLive = q || {}; }
`;

const exported = [
  'VENUES', 'HIDDEN_VENUES', 'PACE_RATE', 'AHEAD_BUCKETS',
  'estimateWait', 'setWaitRange', 'formatWait', 'reportedText', 'estimateText', 'waitToStatus',
  'sessionRates', 'measureQueueRates', 'historicalRateFor', 'nightKey', 'queueStartFor',
  'aheadBucket', 'isQueueReport', 'median', 'computeStatus', 'forecastWait',
  'getVenueById', '_searchNorm', 'venueScore', 'venueSearch', 'areaHits', 'didYouMean',
  'exsumText', 'exsumTimeSince', 'computeBestNow', 'setTestReports', 'closingTonight', 'openingTonight', 'isClosed', 'venueWaitText',
  'closedText', 'nextOpeningText', 'crowdText', 'setModelInputs', 'setQueueLive', 'parseQueueLink', 'queueNoticeAction'
];

const box = {};
new Function('exports', [
  venuesBlock, shims, modelBlock, searchBlock, exsumBlock, bestNowBlock, crowdBlock, queueBlock,
  `Object.assign(exports, { ${exported.join(', ')} });`
].join('\n'))(box);

for (const name of exported) {
  if (box[name] === undefined) throw new Error(`harness: ${name} kom inte med ur src/main.js`);
}

export const {
  VENUES, HIDDEN_VENUES, PACE_RATE, AHEAD_BUCKETS,
  estimateWait, setWaitRange, formatWait, reportedText, estimateText, waitToStatus,
  sessionRates, measureQueueRates, historicalRateFor, nightKey, queueStartFor,
  aheadBucket, isQueueReport, median, computeStatus, forecastWait,
  getVenueById, _searchNorm, venueScore, venueSearch, areaHits, didYouMean,
  exsumText, exsumTimeSince, computeBestNow, setTestReports, closingTonight, openingTonight, isClosed, venueWaitText,
  closedText, nextOpeningText, crowdText, setModelInputs, setQueueLive, parseQueueLink, queueNoticeAction
} = box;

// ── Testdatabyggare ─────────────────────────────────────────────────────────

/** En fast tidpunkt så att testerna inte beror på när de körs. Fredag 2026-10-16, 23:00 lokal tid. */
export const NOW = new Date('2026-10-16T21:00:00.000Z').getTime();

/**
 * En rapport. `minsAgo` räknas bakåt från `at` (default NOW).
 * people_ahead ska vara ett av mittvärdena i AHEAD_BUCKETS: 0, 5, 17, 37, 60.
 */
export function report(venueId, minsAgo, peopleAhead, opts = {}) {
  return {
    venue_id: venueId,
    venue_name: opts.venueName || venueId,
    people_ahead: peopleAhead,
    report_type: opts.type || 'initial',
    queue_session: opts.session || null,
    queue_status: opts.status || null,
    reporter: opts.userId || 'test-user',
    near_venue: opts.near === undefined ? null : opts.near,
    created_at: new Date((opts.at || NOW) - minsAgo * 60000).toISOString()
  };
}

/**
 * En hel kö-session: en initial, valfria uppföljningar, valfri "entered".
 * `points` är [minuterSedan, antalFramför] räknat bakåt från NOW.
 */
export function session(venueId, id, points, opts = {}) {
  return points.map(([minsAgo, ahead], i) => report(venueId, minsAgo, ahead, {
    ...opts,
    session: id,
    type: i === 0 ? 'initial' : (ahead === 0 && opts.entered ? 'entered' : 'followup')
  }));
}

/** Samma rapport från tre olika personer: så många som krävs för att appen ska visa minuter (CONFIRM_PEOPLE). */
export function agreed(venueId, minsAgo, peopleAhead, opts = {}) {
  return ['p1', 'p2', 'p3'].map((userId) => report(venueId, minsAgo, peopleAhead, { ...opts, userId }));
}

/** Väntetiden som texten visas, eller null när ingen skattning finns. */
export function waitText(venueId, reports, now = NOW, hist = null) {
  const est = estimateWait(venueId, reports, now, hist);
  return est ? formatWait(est) : null;
}
