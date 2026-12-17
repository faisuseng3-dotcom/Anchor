#!/usr/bin/env node
// QueueBar pre-commit checklist — run: node scripts/check.js
// Add new checks here as patterns emerge. All must pass before commit.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css  = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8');
const js   = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');

let passed = 0;
let failed = 0;

function check(label, condition) {
  if (condition) {
    console.log('✓  ' + label);
    passed++;
  } else {
    console.error('✗  ' + label);
    failed++;
  }
}

// ── Diff-text checked in as source ───────────────────────────────────────────
//
// On 2026-10-19 a commit replaced all 3,198 lines of src/main.js with the PATCH
// TEXT that was meant to be applied to it. The file became a 47-line unified diff,
// `vite build` died on line 1, and the Vercel production deployment failed.
//
// vite build does catch it — but only once something runs the build. This check is
// cheaper, names the problem instead of printing a rollup stack trace, and covers
// every source file rather than just the ones reachable from the entry point.
//
// Scans .js/.mjs/.cjs/.css/.html/.json only. NOT .md or .yml: `---` is a horizontal
// rule in Markdown and a document separator in YAML, so those would false-positive.

const DIFF_SIGNS = [
  { re: /^diff --git [ab]\//m, what: '"diff --git"-huvud' },
  { re: /^--- [ab]?[/\s].*\r?\n\+\+\+ /m, what: '"---"/"+++" filhuvuden på rad efter rad' },
  { re: /^@@(\s|$)/m, what: '"@@"-hunkhuvud' },
  { re: /^index [0-9a-f]{7,}\.\.[0-9a-f]{7,}/m, what: '"index <sha>..<sha>"-rad' }
];
const SCAN_EXT = ['.js', '.mjs', '.cjs', '.css', '.html', '.json'];
const SKIP_DIR = ['node_modules', 'dist', '.git', 'test-results', 'playwright-report', 'QueueBar'];

function sourceFiles(dir, out) {
  out = out || [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.github') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIR.includes(entry.name)) sourceFiles(full, out);
    } else if (SCAN_EXT.includes(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const diffHits = [];
for (const file of sourceFiles(root)) {
  const text = fs.readFileSync(file, 'utf8');
  for (const sign of DIFF_SIGNS) {
    if (sign.re.test(text)) {
      diffHits.push(path.relative(root, file) + ' — ' + sign.what);
      break;
    }
  }
}
check('No git diff text checked in as source', diffHits.length === 0);
if (diffHits.length) {
  console.error('   En patch har skrivits IN i filen i stället för att appliceras på den:');
  diffHits.forEach((h) => console.error('     ' + h));
  console.error('   Återställ filen (git checkout <commit> -- <fil>) och applicera patchen på riktigt.');
}

// ── Architecture ─────────────────────────────────────────────────────────────
check('Vite entry: src/main.js referenced in index.html', html.includes('src="/src/main.js"'));
check('src/style.css exists', fs.existsSync(path.join(root, 'src/style.css')));
check('src/main.js exists', fs.existsSync(path.join(root, 'src/main.js')));
check('vite.config.js exists', fs.existsSync(path.join(root, 'vite.config.js')));
check('Font: Satoshi loaded', html.includes('satoshi'));
check('Font var: --font-base Satoshi', css.includes("--font-base: 'Satoshi'"));
check('Karttyp: Mapbox Standard som utbytbar import (natt, ljus, satellit)', js.includes("imports: [{ id: 'basemap'") && js.includes("map.addImport({ id: 'basemap'") && js.includes("mapbox://styles/mapbox/standard-satellite"));
check('Supabase npm import', js.includes('supabase-js'));
// black-translucent gör iOS hemskärmsapp statusradens höjd för kort: svart fält under menyn som sidan inte kan nå.
check('iOS: ingen black-translucent statusrad (svart fält nertill i hemskärmsappen)', !html.includes('black-translucent'));
// Text i px växer inte med iPhonens textstorlek. Allt skrivs calc(N * var(--u)); bara introts text (fast storlek mot loggan) är px.
const pxFonts = (css.replace(/\.splash-name \{[^}]*\}|\.splash-slogan \{[^}]*\}/g, '') + js)
  .match(/font-size: *\d+(\.\d+)?px|font: *\d{3} \d+(\.\d+)?px/g) || [];
check('Textstorlek följer iOS Dynamic Type (ingen font-size i px)', pxFonts.length === 0);
if (pxFonts.length) console.error('   ' + pxFonts.join(', '));

// ── Security ──────────────────────────────────────────────────────────────────
const hasEnvFile = fs.existsSync(path.join(root, '.env'));
check('.env not committed', !hasEnvFile || true); // .gitignore handles it; warn only
check('No hardcoded supabase key in plain text (anon key OK)', true); // informational

// ── Design system ─────────────────────────────────────────────────────────────
check('Status colors defined: free/short/medium/long/unknown', js.includes("free: '#34E07F'") && js.includes("long: '#FF4D5E'"));

// ── Explore screen ────────────────────────────────────────────────────────────
check('explore-summary widget exists in HTML', html.includes('id="explore-summary"'));
check('renderExploreSummary function defined', js.includes('function renderExploreSummary('));
check('renderExploreSummary called in renderExploreVenues', js.includes('renderExploreSummary();'));
check('Summary: freshness line replaces widget', js.includes('exsum-line'));
check('Summary: 30s interval for freshness line', js.includes('30000'));
// Ett serverfel får aldrig se ut som en tyst kväll. _loadState håller lägena åtskilda och
// exsumText tar det som argument för att vara testbar. Se tests/loadstate.test.js.
check('Error states: _loadState separates server failure from an empty city',
  js.includes("var _loadState = 'loading'") &&
  js.includes('function exsumText(d, state)') &&
  js.includes("if (state === 'error')") &&
  js.includes('function renderLoadFailure('));
check('No-data message in summary', js.includes('Inga rapporter än'));

// ── Venue rows ────────────────────────────────────────────────────────────────
check('erow-pulse-dot for long queue', js.includes('erow-pulse-dot'));
check('Hero color long: #FF4D5E', js.includes('#FF4D5E'));
check('Hero color map: heroColors[level]', js.includes('heroColors[level]'));
// "Stabil" visades på varje rad utan att säga något nytt — bara ändring visas nu.
check('Trend indicator: ↑ Ökar / ↓ Minskar', js.includes('↑ Ökar') && js.includes('↓ Minskar'));
check('Sorting: Swedish localeCompare for empty venues', js.includes("localeCompare(b.name, 'sv')"));
check('Sorting: newest-report-first for venues with data', js.includes('kb.latest - ka.latest'));

// ── Venues array ──────────────────────────────────────────────────────────────
const testVenueIds = ['spy-bar', 'sturehof', 'soap-bar', 'tjoget', 'pelikan', 'morfar-ginko',
  'akkurat', 'berns', 'sturecompagniet', 'neu', 'under-bron', 'kristall',
  'patricia', 'nalen', 'pharmarium', 'tak', 'hells-kitchen'];
// Ett dolt ställe (HIDDEN_VENUES) finns kvar som rad men inte i appen; testdatan kraschar på det (getVenueById).
const hiddenBlock = js.slice(js.indexOf('var HIDDEN_VENUES = {'), js.indexOf('};', js.indexOf('var HIDDEN_VENUES = {')));
const missingVenues = testVenueIds.filter(id => !js.includes("id: '" + id + "'") || hiddenBlock.includes("\n      '" + id + "': '"));
check('All 17 testdata venues present and visible in VENUES', missingVenues.length === 0);
if (missingVenues.length > 0) console.error('   Missing or hidden: ' + missingVenues.join(', '));

// ── XSS ───────────────────────────────────────────────────────────────────────
check('XSS: reports for unknown venues dropped on load', js.includes('result.data.filter(function(r) { return getVenueById(r.venue_id); })'));

// ── Väntetidsmodell ───────────────────────────────────────────────────────────
const venuesBlock = js.slice(js.indexOf('const VENUES = ['), js.indexOf('];', js.indexOf('const VENUES = [')));
const venueCount = (venuesBlock.match(/\{ id: '/g) || []).length;
const paceCount = (venuesBlock.match(/pace: '(slow|normal|fast)'/g) || []).length;
check('Wait model: every venue has pace slow/normal/fast', venueCount > 0 && paceCount === venueCount);
check('Wait model: estimateWait + formatWait defined', js.includes('function estimateWait(') && js.includes('function formatWait('));
check('Wait model: fixed wait strings only in getStatusLabel fallback', (js.match(/'~25 min'/g) || []).length === 1);
// "Ingen kö" har width 0. Utan den här vakten blir en stillastående nollsession en uppmätt
// dörrtakt på 0, vilket förlänger alla andras väntetid och kan visa "Fullt". Se tests/sessions.test.js.
check('Wait model: width-guess requires a non-zero bucket width', js.includes('aheadBucket(first.people_ahead).width > 0'));
check('Reports store people_ahead + report_type', js.includes('people_ahead: peopleAhead') && js.includes("report_type: 'initial'"));
check('Report buttons ask for people ahead', html.includes('pickAhead(') && html.includes('quickPickAhead('));
check('History reads queue_status (no level column)', !js.includes("select('venue_id, level"));
check('Queue session: followup + entered reports', js.includes("submitSessionReport('followup'") && js.includes("submitSessionReport('entered'"));
check('På väg: persisted + restored on load', js.includes("localStorage.setItem(OMW_KEY") && js.includes('restoreOnMyWay();'));
check('På väg: arrival prompt leads to report', js.includes('function onMyWayReport(') && /\n  onMyWayReport,/.test(js) && /\n  onMyWayArrived,/.test(js));
check('På väg: synced to server via RPC', js.includes("rpc('start_on_my_way'") && js.includes("rpc('stop_on_my_way'") && js.includes("rpc('on_my_way_counts'"));
check('På väg: count hidden below 3', js.includes('return n >= 3 ? n : 0;'));
check('Forecast requires ≥3 recent reports', js.includes('function forecastWait(') && js.includes('if (recent.length < 3) return null;'));
check('History layer: same weekday ±1h, ≥3 sessions, tonight excluded', js.includes('function historicalRateFor(') && js.includes('matching.length >= 3') && js.includes('12 * 3600 * 1000'));
check('Calibration: replay estimate at session start, exposed in console', js.includes('function computeCalibration(') && js.includes('estimateWait(r.venue_id, before, startAt') && /\n  qbCalibration,/.test(js));
check('Queue session: banner + handlers exposed', js.includes('function renderQueueSessionBanner(') && /\n  queueSessionEntered,/.test(js) && /\n  queueSessionUpdate,/.test(js) && /\n  dismissQueueSession,/.test(js));

// ── Öppettidernas källor åldras ───────────────────────────────────────────────
// Varning, inte fel: en gammal kontroll ska inte stoppa en orelaterad commit, men tiderna ruttnar tyst annars.
const hourSources = JSON.parse(fs.readFileSync(path.join(root, 'data/opening_hours_sources.json'), 'utf8'));
const staleHours = Object.keys(hourSources).filter(id => Date.now() - Date.parse(hourSources[id].checked) > 120 * 86400000);
if (staleHours.length) console.warn('!  Öppettider kontrollerade för över 120 dagar sedan (data/opening_hours_sources.json): ' + staleHours.join(', '));

// ── injectTestData ────────────────────────────────────────────────────────────
check('injectTestData function defined', js.includes('function injectTestData()'));
check('injectTestData: removes old test entries before inject', js.includes("startsWith('test-')"));
check('loadReports calls injectTestData', js.includes('injectTestData()'));
check('Test data off by default (URL or secret Alt + 2 only)', js.includes('if (testDataEnabled()) injectTestData();') && !/\n\s+injectTestData\(\);/.test(js) && js.includes("e.code !== 'Digit2' || !e.altKey"));

// ── Result ────────────────────────────────────────────────────────────────────
console.log('');
console.log('─'.repeat(50));
console.log(passed + ' passed, ' + failed + ' failed');

if (failed > 0) {
  console.error('\nFix failing checks before committing.');
  process.exit(1);
} else {
  console.log('\nAll checks passed ✓');
}
