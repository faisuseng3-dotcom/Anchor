// Qbar för krogar: statistiken räknas i Supabase (supabase/migrations/20261118000000_krog.sql), men ska räknas som
// appen. Här körs migreringen i en riktig Postgres (PGlite, i minnet) och SQL-modellen jämförs med estimateWait,
// sessionRates och historicalRateFor ur src/main.js på slumpade men fasta kvällar. Larmar testet har modellen ändrats
// på ett ställe men inte det andra. Sist: vem som får läsa och skriva vad.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  estimateWait, estimateText, waitToStatus, sessionRates, historicalRateFor, setModelInputs, PACE_RATE, NOW
} from './harness.js';

const MIGRATIONS = ['20261118000000_krog.sql', '20261118010000_krog_no_direct_reports.sql', '20261202000000_queue_buckets.sql',
  '20261203010000_near_venue_sure.sql', '20261203020000_minutes_need_rate.sql', '20261206000000_krog_minutes_measured.sql',
  '20261207000000_krog_stats_speed.sql', '20261215010000_door_and_calibration.sql']
  .map((f) => readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8'));
const MIN = 60000;
let db;

// Fast slump: samma kvällar varje körning.
function rng(seed) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// En kväll vid `at`: lösa kömätningar från fem personer och några kö-sessioner med uppföljningar.
function evening(rand, at) {
  const pick = (xs) => xs[Math.floor(rand() * xs.length)];
  const rows = [];
  const row = (minsAgo, ahead, extra = {}) => rows.push({
    venue_id: 'berns', report_type: 'initial', people_ahead: ahead, queue_session: null,
    near_venue: pick([null, true, true, false]), reporter: pick(['p1', 'p2', 'p3', 'p4', 'p5']),
    created_at: new Date(at - Math.round(minsAgo * 60) * 1000).toISOString(), ...extra
  });
  for (let i = 0, n = Math.floor(rand() * 8); i < n; i++) row(rand() * 55, pick([0, 5, 17, 37, 60]));
  for (let s = 0, n = Math.floor(rand() * 4); s < n; s++) {
    let t = 10 + rand() * 40, ahead = pick([5, 17, 37, 60]);
    const id = 'qs-' + rand();
    row(t, ahead, { queue_session: id });
    for (let k = 0, m = 1 + Math.floor(rand() * 3); k < m && t > 4; k++) {
      t -= 3 + rand() * 12;
      ahead = pick([ahead, ahead, 0, 5, 17].filter((a) => a <= ahead));
      row(Math.max(0, t), ahead, { queue_session: id, report_type: ahead === 0 && rand() < 0.5 ? 'entered' : 'followup' });
    }
  }
  return rows;
}

async function load(rows) {
  await db.exec('delete from reports');
  for (const r of rows) {
    await db.query(
      'insert into reports (venue_id, report_type, people_ahead, queue_session, near_venue, reporter, created_at) values ($1,$2,$3,$4,$5,$6,$7)',
      [r.venue_id, r.report_type, r.people_ahead, r.queue_session, r.near_venue, r.reporter, r.created_at]);
  }
}

beforeAll(async () => {
  db = new PGlite();
  // Det Supabase har som migreringen använder: rollerna, auth.users/auth.uid() och kolumnerna i reports och on_my_way.
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    create table public.reports (id uuid primary key default gen_random_uuid(), venue_id text not null,
      report_type text not null default 'initial', people_ahead smallint, queue_session text, near_venue boolean,
      reporter text, net text, user_id text, created_at timestamptz not null);
    create table public.on_my_way (user_id text primary key, venue_id text not null, expires_at timestamptz not null);
    -- Som i produktionen (20261111030000_hide_user_id): alla kolumner utom user_id.
    grant select (id, venue_id, report_type, people_ahead, queue_session, near_venue, reporter, created_at)
      on public.reports to anon, authenticated;
    grant insert on public.reports to anon, authenticated;
    -- pg_cron finns inte i PGlite. queue_dwells och app_secrets som 20261111070000_ip_limit och 20261215000000_queue_dwells.
    create schema cron;
    create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
    create table public.app_secrets (key text primary key, value text not null);
    create table public.queue_dwells (id uuid primary key default gen_random_uuid(), venue_id text, candidates text[] not null default '{}',
      started_at timestamptz not null, ended_at timestamptz, still_min smallint, outcome text,
      confirmed boolean not null default false, guest boolean not null default false, attested boolean not null default false, net text);
  `);
  for (const sql of MIGRATIONS) await db.exec(sql);
}, 60000);

describe('SQL-modellen räknar som appen', () => {
  // Samma kväll i SQL och i appen: kö, minuter, intervall, text och status. false när ingen kö finns (båda tomma).
  async function same(rows, prior, known) {
    await load(rows);
    const sql = (await db.query('select * from qbar_estimate($1, $2, $3, $4)', ['berns', new Date(NOW).toISOString(), prior, known])).rows[0];
    const est = estimateWait('berns', rows, NOW, known ? { rate: prior } : null);
    if (!est) { expect(sql.ahead, JSON.stringify(rows)).toBeNull(); return false; }
    const got = { ahead: sql.ahead, mins: +sql.mins.toFixed(9), low: sql.low, high: sql.high, confirmed: sql.confirmed,
      full: sql.is_full, text: sql.wait_text, status: sql.status };
    expect(got, JSON.stringify(rows)).toEqual({ ahead: est.ahead, mins: +est.mins.toFixed(9), low: est.low,
      high: est.high, confirmed: est.confirmed, full: est.full,
      text: estimateText(est), status: est.confirmed ? waitToStatus(est) : 'few' });
    return true;
  }

  it('qbar_estimate ger samma kö, minuter, text och status som estimateWait', async () => {
    const rand = rng(7);
    let compared = 0;
    for (let i = 0; i < 150; i++) {
      const rows = evening(rand, NOW);
      // Var femte kväll utan tidigare kvällars takt: bara startgissningen (berns: slow), och då inga minuter.
      const known = i % 5 !== 4;
      const prior = known ? [0.7, 1, 2, 3][i % 4] : PACE_RATE.slow;
      if (await same(rows, prior, known)) compared++;
    }
    expect(compared).toBeGreaterThan(100); // slumpen ska ge riktiga köer, inte mest tomma kvällar
  });

  it('dörräknaren och kalibreringen räknas lika: door_ticks/venue_calibration i SQL, _doorRates/_calibration i appen', async () => {
    const rand = rng(13);
    let compared = 0, minutes = 0;
    try {
      for (let i = 0; i < 120; i++) {
        const rows = evening(rand, NOW);
        const known = i % 3 !== 2;
        const prior = known ? [0.7, 1, 2, 3][i % 4] : PACE_RATE.slow;
        // Under 5 tick senaste 15 min räknas dörren inte (door_rates ger då ingen rad); 45 tick (3/min) kläms ofta uppifrån.
        const ticks = [0, 3, 5, 9, 45][i % 5], factor = [1, 0.5, 1.6, 2][i % 4];
        await db.exec('delete from door_ticks; delete from venue_calibration');
        for (let k = 0; k < ticks; k++) {
          await db.query("insert into door_ticks (venue_id, at) values ('berns', $1)", [new Date(NOW - (0.5 + rand() * 14) * MIN).toISOString()]);
        }
        if (factor !== 1) await db.query("insert into venue_calibration (venue_id, factor, n) values ('berns', $1, 5)", [factor]);
        setModelInputs(ticks >= 5 ? { berns: { rate: ticks / 15, n: ticks } } : {}, factor !== 1 ? { berns: factor } : {});
        if (await same(rows, prior, known)) compared++;
        // Dörren ensam räcker för minuter: ingen kö-session i kväll och ingen tidigare kvälls takt.
        const est = estimateWait('berns', rows, NOW, known ? { rate: prior } : null);
        if (est && !known && ticks >= 5 && est.confirmed && est.ahead && /min$/.test(estimateText(est))) minutes++;
      }
    } finally {
      setModelInputs({}, {});
      await db.exec('delete from door_ticks; delete from venue_calibration');
    }
    expect(compared).toBeGreaterThan(80);
    expect(minutes).toBeGreaterThan(0);
  });

  it('kalibreringen ändrar minuterna med faktorn och dörren väger 3', () => {
    const rows = ['p1', 'p2', 'p3'].map((reporter, i) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 37,
      queue_session: null, near_venue: true, reporter, created_at: new Date(NOW - (5 + i) * MIN).toISOString() }));
    try {
      setModelInputs({ berns: { rate: 2, n: 30 } }, { berns: 1.5 });
      const est = estimateWait('berns', rows, NOW, { rate: 1 });
      expect(est.mins).toBeCloseTo(37 / ((3 * 2 + 2 * 1) / 5) * 1.5, 9);
      expect(est.source).toBe('live');
    } finally { setModelInputs({}, {}); }
  });

  it('dörrtakten kläms till 0,5–2× takten utan dörr: krogen flyttar väntetiden högst en bit', () => {
    const rows = ['p1', 'p2', 'p3'].map((reporter, i) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 37,
      queue_session: null, near_venue: true, reporter, created_at: new Date(NOW - (5 + i) * MIN).toISOString() }));
    try {
      setModelInputs({ berns: { rate: 100, n: 1500 } }, {});
      expect(estimateWait('berns', rows, NOW, { rate: 1 }).rate).toBeCloseTo((3 * 2 + 2 * 1) / 5, 9);
      setModelInputs({ berns: { rate: 0.01, n: 5 } }, {});
      expect(estimateWait('berns', rows, NOW, { rate: 1 }).rate).toBeCloseTo((3 * 0.5 + 2 * 1) / 5, 9);
    } finally { setModelInputs({}, {}); }
  });

  it('qbar_rates och qbar_prior ger samma takter som sessionRates och historicalRateFor', async () => {
    const rand = rng(11);
    // Åtta veckor av kvällar runt 22–01, så att samma veckodag ±1 timme har flera sessioner.
    const rows = [];
    for (let d = 0; d < 56; d++) {
      for (let k = 0; k < 3; k++) {
        const at = NOW - d * 24 * 60 * MIN + Math.round((rand() * 4 - 2) * 60) * MIN;
        rows.push(...evening(rand, at).filter((r) => r.queue_session));
      }
    }
    await load(rows);
    // Fönstret täcker alla rader (några kvällar slutar efter NOW), som när appen läser 8 veckor bakåt.
    const since = new Date(NOW - 9 * 7 * 24 * 60 * MIN).toISOString(), until = new Date(NOW + 24 * 60 * MIN).toISOString();
    const sql = (await db.query('select rate, started_at from qbar_rates($1, $2, $3)', ['berns', since, until])).rows;
    const js = sessionRates(rows);
    const key = (rate, t) => new Date(t).getTime() + ':' + rate.toFixed(9);
    expect(sql.map((r) => key(r.rate, r.started_at)).sort()).toEqual(js.map((r) => key(r.rate, r.startedAt)).sort());

    const rates = sql.map((r) => r.rate), starts = sql.map((r) => r.started_at.toISOString());
    let found = 0;
    for (let h = -30; h <= 30; h++) {
      const at = NOW + h * 60 * MIN;
      const p = (await db.query('select qbar_prior($1::float8[], $2::timestamptz[], $3, -1) p', [rates, starts, new Date(at).toISOString()])).rows[0].p;
      const want = historicalRateFor('berns', js, at);
      expect(p === -1 ? null : +p.toFixed(9), 'at ' + new Date(at).toISOString()).toBe(want && +want.rate.toFixed(9));
      if (want) found++;
    }
    expect(found).toBeGreaterThan(5);
  });
});

describe('Vem når vad', () => {
  const BERNS = '00000000-0000-0000-0000-00000000000b', STRANGER = '00000000-0000-0000-0000-00000000000c';
  const as = async (role, uid, sql) => {
    await db.exec(`set role ${role}; select set_config('test.uid', '${uid || ''}', false);`);
    try { return await db.query(sql); } finally { await db.exec('reset role'); }
  };

  beforeAll(async () => {
    await db.exec(`
      insert into auth.users values ('${BERNS}', 'Kvall@berns.se', now()), ('${STRANGER}', 'falsk@berns.se', null);
      insert into venue_accounts values ('kvall@berns.se', 'berns', 'slow'), ('falsk@berns.se', 'berns', 'slow');
    `);
  });
  it('bara ett inloggat ställe med avtal och bekräftad e-post får statistik', async () => {
    await expect(as('anon', null, 'select venue_stats()')).rejects.toThrow(/permission denied/);
    await expect(as('authenticated', STRANGER, 'select venue_stats()')).rejects.toThrow(/inget avtal/);
    const stats = (await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s;
    expect(stats.venue_id).toBe('berns');
  });

  it('kön just nu i statistiken är appens text för samma rapporter', async () => {
    const now = Date.now();
    const rows = ['p1', 'p2', 'p3'].map((p, i) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 37,
      queue_session: null, near_venue: true, reporter: p, created_at: new Date(now - (5 + i) * MIN).toISOString() }));
    await load(rows);
    const stats = (await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s;
    const est = estimateWait('berns', rows, now, null); // berns har pace slow, som kontot
    expect(stats.now).toEqual({ text: estimateText(est), status: waitToStatus(est), fresh: 3 });
    expect(stats.now.text).toBe('25–49 i kö'); // ingen takt mätt, varken i kväll eller tidigare kvällar: inga minuter
  });

  it('kurvan har minuter bara där appen hade visat minuter: med mätt dörrtakt', async () => {
    // Förra veckans kväll 22:00 är punkt 8 i last_week (var 15:e minut från 20:00).
    const at = (await db.query(`select ((((now() - interval '6 hours') at time zone 'Europe/Stockholm')::date - 7)
      + time '22:00') at time zone 'Europe/Stockholm' t`)).rows[0].t.getTime();
    const row = (p, minsBefore, extra = {}) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 37,
      queue_session: null, near_venue: true, reporter: p, created_at: new Date(at - minsBefore * MIN).toISOString(), ...extra });
    const point = async () => (await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s.last_week[8];
    const agreed = [row('p1', 5), row('p2', 6), row('p3', 7)];
    await load(agreed);
    expect(await point()).toBeNull(); // "25–49 i kö": bara startgissningen, ingen mätt takt
    const measured = [...agreed, row('p4', 20, { queue_session: 'qs' }),
      row('p4', 8, { queue_session: 'qs', report_type: 'followup', people_ahead: 17 })];
    await load(measured);
    const est = estimateWait('berns', measured, at, null);
    expect(estimateText(est)).toMatch(/min$/);
    expect(await point()).toBeCloseTo(est.mins, 1);
  });

  it('raden läses av alla men skrivs bara av stället, och bara via save_venue_note', async () => {
    await as('authenticated', BERNS, "select save_venue_note(' Från 22:00 ', '', 'DJ i Salongen')");
    const row = (await as('anon', null, 'select venue_id, entry, guestlist, tonight from venue_notes')).rows;
    expect(row).toEqual([{ venue_id: 'berns', entry: 'Från 22:00', guestlist: null, tonight: 'DJ i Salongen' }]);
    await expect(as('authenticated', STRANGER, "select save_venue_note('x', 'x', 'x')")).rejects.toThrow(/inget avtal/);
    await expect(as('anon', null, "select save_venue_note('x', 'x', 'x')")).rejects.toThrow(/permission denied/);
    await expect(as('authenticated', BERNS, "update venue_notes set entry = 'x'")).rejects.toThrow(/permission denied/);
    await expect(as('anon', null, 'select * from venue_accounts')).rejects.toThrow(/permission denied/);
    // Inloggat ställe: inga rapporter direkt, bara venue_stats(). Anon (appen) läser som förut.
    await expect(as('authenticated', BERNS, 'select venue_id from reports')).rejects.toThrow(/permission denied/);
    await expect(as('authenticated', BERNS, "insert into reports (venue_id, created_at) values ('berns', now())")).rejects.toThrow(/permission denied/);
    expect((await as('anon', null, 'select venue_id from reports')).rows.length).toBeGreaterThan(0);
    await expect(as('anon', null, "select * from qbar_estimate('berns', now(), 2)")).rejects.toThrow(/permission denied/);
  });

  it('dörräknaren: bara stället räknar, appen läser takten från 5 tick', async () => {
    await expect(as('anon', null, 'select door_tick(1)')).rejects.toThrow(/permission denied/);
    await expect(as('authenticated', STRANGER, 'select door_tick(1)')).rejects.toThrow(/inget avtal/);
    await expect(as('authenticated', BERNS, 'select door_tick(2)')).rejects.toThrow(/ogiltigt anrop/);
    await expect(as('anon', null, 'select * from door_ticks')).rejects.toThrow(/permission denied/);
    try {
      // Högst ett tick per 1,5 s: andra ticket direkt efter stoppas, och räknas inte.
      expect((await as('authenticated', BERNS, 'select door_tick(1) n')).rows[0].n).toBe(1);
      await expect(as('authenticated', BERNS, 'select door_tick(1)')).rejects.toThrow(/too_fast/);
      for (let k = 2; k <= 5; k++) {
        await db.exec("update door_ticks set at = at - interval '2 seconds'"); // som om räknaren tryckts lugnt
        expect((await as('authenticated', BERNS, 'select door_tick(1) n')).rows[0].n).toBe(k);
      }
      expect((await as('anon', null, 'select * from door_rates()')).rows).toEqual([{ venue_id: 'berns', rate: 5 / 15, n: 5 }]);
      expect((await as('authenticated', BERNS, 'select door_tick(-1) n')).rows[0].n).toBe(4);
      expect((await as('anon', null, 'select * from door_rates()')).rows).toEqual([]);
      expect((await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s.door).toEqual({ rate: null, n: 4 });
    } finally { await db.exec('delete from door_ticks'); }
  });

  it('kvällens kömätningar i statistiken: räknade som queue_live, utan gräns på 3 nät', async () => {
    await db.exec(`
      insert into queue_dwells (venue_id, started_at, ended_at, still_min, outcome, confirmed, guest, net) values
        ('berns', now() - interval '3 minutes', null, null, null, false, false, 'a'),
        ('berns', now() - interval '3 minutes', null, null, null, false, false, 'b'),
        ('berns', now() - interval '3 minutes', now() - interval '1 minute', 20, 'in', true, false, 'c'),
        ('berns', now() - interval '3 minutes', now() - interval '1 minute', 30, 'in', false, false, 'd'),
        ('berns', now() - interval '3 minutes', now() - interval '1 minute', 10, 'left', false, false, 'e'),
        ('berns', now() - interval '3 minutes', now() - interval '1 minute', 50, 'in', true, true, 'f'),
        (null, now() - interval '3 minutes', null, null, null, false, false, 'g');
    `);
    try {
      // Bekräftade väger 2: 20, 20, 30. Gästlistan (50) räknas inte.
      expect((await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s.measured)
        .toEqual({ now_n: 2, tonight_n: 5, wait_min: 20, in_share: 0.67 });
      // Attestering påslagen: obekräftade utan attestering räknas inte.
      await db.exec("insert into app_secrets values ('attest_required', 'true')");
      expect((await as('authenticated', BERNS, 'select venue_stats() s')).rows[0].s.measured)
        .toEqual({ now_n: 0, tonight_n: 1, wait_min: 20, in_share: 1 });
    } finally { await db.exec("delete from queue_dwells; delete from app_secrets"); }
  });

  it('kalibreringen: medianen av uppmätt kötid / appens minuter vid köstarten, från 5 mätningar', async () => {
    const day = 24 * 60 * MIN, base = Date.now() - 30 * MIN;
    const stills = [20, 30, 40, 50, 60, 45];
    const rows = [], ratios = [];
    stills.forEach((still, i) => {
      const t = base - (i + 1) * day;
      const r = ['p1', 'p2', 'p3'].map((reporter, k) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 17 + 20 * (i % 2),
        queue_session: null, near_venue: true, reporter, created_at: new Date(t - (5 + k) * MIN).toISOString() }));
      rows.push(...r);
      ratios.push(still / estimateWait('berns', r, t, null).mins); // berns: slow, som kontot; inga tidigare kvällar
    });
    await load(rows);
    const dwell = (i, still, extra = '') => db.exec(`insert into queue_dwells (venue_id, started_at, ended_at, still_min, outcome, confirmed, guest)
      values ('berns', '${new Date(base - (i + 1) * day).toISOString()}', '${new Date(base - (i + 1) * day + still * MIN).toISOString()}', ${still}, ${extra || "'in', true, false"})`);
    try {
      for (let i = 0; i < stills.length; i++) await dwell(i, stills[i]);
      await dwell(0, 5, "'in', true, true"); // gästlista
      await dwell(1, 5, "'left', true, false");
      await dwell(2, 59, "'unknown', true, false");
      await db.exec("insert into venue_calibration values ('berns', 2, 9)"); // den gamla faktorn påverkar inte den nya
      await db.exec('select qbar_calibrate()');
      const s = ratios.slice().sort((a, b) => a - b), want = (s[2] + s[3]) / 2;
      const got = (await as('anon', null, 'select * from venue_calibration_public()')).rows;
      expect(got.length).toBe(1);
      expect(got[0].venue_id).toBe('berns');
      expect(got[0].factor).toBeCloseTo(want, 9);
      await expect(as('anon', null, 'select qbar_calibrate()')).rejects.toThrow(/permission denied/);
      await expect(as('anon', null, 'select * from venue_calibration')).rejects.toThrow(/permission denied/);
      // Färre än 5 mätningar: ingen faktor.
      await db.exec("delete from queue_dwells where still_min in (20, 30); select qbar_calibrate()");
      expect((await db.query('select * from venue_calibration')).rows).toEqual([]);
    } finally { await db.exec('delete from queue_dwells; delete from venue_calibration'); }
  });
});
