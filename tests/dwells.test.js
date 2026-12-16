// Kömätningen, visningar, belöningar och sändare (supabase/migrations/20261215000000_queue_dwells.sql, docs/KOMATNING.md
// avsnitt 3). Samma uppsättning som tests/hardening.test.js: alla migreringar i ordning i PGlite.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { VENUES } from './harness.js';

const dir = new URL('../supabase/migrations/', import.meta.url);
let db;

const [A, B, C, D] = ['berns', ...VENUES.map((v) => v.id).filter((id) => id !== 'berns')];
const headers = (h) => db.query("select set_config('request.headers', $1, false)", [h ? JSON.stringify(h) : '']);
let ip = 0;
// Varje anrop från ett nytt nät, om inget annat sägs.
const start = async (venues, o = {}) => {
  const id = o.id || randomUUID();
  await headers({ 'cf-connecting-ip': o.ip || '10.0.0.' + (++ip) });
  await db.query('select dwell_start($1, $2, $3, $4)', [id, venues, 'waited' in o ? o.waited : 10, o.token ?? null]);
  return id;
};
const end = (id, still, outcome = 'in') => db.query('select dwell_end($1, $2, $3)', [id, still, outcome]);
const answer = (id, venue, guest = false) => db.query('select dwell_answer($1, $2, $3)', [id, venue, guest]);
const live = async () => (await db.query('select * from queue_live() order by venue_id')).rows;
const asAnon = async (fn) => { await db.exec('set role anon'); try { return await fn(); } finally { await db.exec('reset role'); } };
const token = async (exp, secret) => {
  const s = secret ?? (await db.query("select value from app_secrets where key = 'attest_secret'")).rows[0].value;
  return exp + '.' + createHash('sha256').update(s + '.' + exp).digest('hex');
};
const unix = (sec) => Math.floor(Date.now() / 1000) + sec;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create schema cron;
    create function cron.schedule(text, text, text) returns bigint language sql as $$ select 1::bigint $$;
    create publication supabase_realtime;
  `);
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(new URL(f, dir), 'utf8').replace('create extension if not exists pg_cron;', ''));
  }
  await db.exec(readFileSync(new URL('../supabase/venues.sql', import.meta.url), 'utf8'));
}, 60000);

beforeEach(async () => {
  await db.exec(`delete from queue_dwells; delete from report_ip_log; delete from reports; delete from venue_rewards;
                 delete from app_secrets where key = 'attest_required';`);
  await headers(null);
});

describe('dwell_start/answer/cancel/end', () => {
  it('nekar orimliga anrop och okända ställen', async () => {
    for (const [v, w] of [[[A], 4], [[A], 31], [[A], null], [[], 10], [[A, B, C, D], 10], [[A, A], 10]]) {
      await expect(start(v, { waited: w })).rejects.toThrow(/ogiltigt anrop/);
    }
    await expect(start(['finns-inte'])).rejects.toThrow(/unknown_venue/);
    await expect(start([A, 'qbar-demo'])).rejects.toThrow(/unknown_venue/);
    const id = await start([A]);
    for (const [s, o] of [[4, 'in'], [121, 'in'], [null, 'in'], [10, 'inne'], [10, null]]) {
      await expect(end(id, s, o)).rejects.toThrow(/ogiltigt anrop/);
    }
  });

  it('omsändning: samma start och slut igen ändrar ingenting och räknas inte i IP-spärren', async () => {
    const id = await start([A], { ip: '9.9.9.9', waited: 12 });
    await start([A], { id, ip: '9.9.9.9', waited: 20 });
    await end(id, 15, 'in');
    await end(id, 40, 'left');
    const { rows } = await db.query(`select venue_id, still_min, outcome,
      extract(epoch from now() - started_at)::int / 60 waited, extract(second from started_at)::int sec from queue_dwells`);
    expect(rows).toEqual([{ venue_id: A, still_min: 15, outcome: 'in', waited: 12, sec: 0 }]);
    expect((await db.query('select count(*)::int n from report_ip_log where kind = $1', ['dwell'])).rows[0].n).toBe(1);
  });

  it('högst 60 starter i timmen per nät', async () => {
    for (let i = 0; i < 60; i++) await start([A], { ip: '8.8.8.8' });
    await expect(start([A], { ip: '8.8.8.8' })).rejects.toThrow(/ip_limited/);
  });

  it('svaret måste vara en kandidat och komma inom 4 h; avbryt raderar', async () => {
    const id = await start([A, B]);
    expect((await db.query('select venue_id from queue_dwells')).rows[0].venue_id).toBeNull();
    await expect(answer(id, C)).rejects.toThrow(/ogiltigt anrop/);
    await answer(id, B, true);
    expect((await db.query('select venue_id, confirmed, guest from queue_dwells')).rows)
      .toEqual([{ venue_id: B, confirmed: true, guest: true }]);
    await db.query("update queue_dwells set started_at = now() - interval '5 hours'");
    await expect(answer(id, A)).rejects.toThrow(/ogiltigt anrop/);
    await db.query('select dwell_cancel($1)', [id]);
    expect((await db.query('select count(*)::int n from queue_dwells')).rows[0].n).toBe(0);
    await answer(id, A); // borttagen rad: omsändningen gör ingenting
  });
});

describe('queue_live', () => {
  it('pågående visas först från 3 nät', async () => {
    await start([A], { ip: '7.7.7.1' }); await start([A]);
    await start([A], { ip: '7.7.7.1' }); // samma nät som den första
    expect(await live()).toEqual([]);
    await start([A]);
    expect(await live()).toEqual([{ venue_id: A, now_n: 3, wait_min: null, wait_n: 0 }]);
  });

  it('väntan: bara "in" 5–60 min, inte gästlista eller tvetydiga, bekräftade väger dubbelt', async () => {
    const done = async (still, o = {}) => {
      const id = await start(o.venues || [A]);
      if (o.answer) await answer(id, o.answer, o.guest);
      await end(id, still, o.outcome || 'in');
    };
    await done(10); await done(20);
    expect(await live()).toEqual([]); // 2 nät
    await done(30, { venues: [A, B], answer: A });
    expect(await live()).toEqual([{ venue_id: A, now_n: 0, wait_min: 25, wait_n: 3 }]); // 10, 20, 30, 30
    await done(5, { outcome: 'left' });
    await done(90);
    await done(5, { venues: [A, B] });
    await done(5, { venues: [A, B], answer: A, guest: true });
    await done(5, { outcome: 'unknown' });
    expect(await live()).toEqual([{ venue_id: A, now_n: 0, wait_min: 25, wait_n: 3 }]);
    await db.query("update queue_dwells set ended_at = now() - interval '50 minutes'");
    expect(await live()).toEqual([]);
  });

  it('attest_required: bara bekräftade eller rader med giltig token räknas', async () => {
    await db.query("insert into app_secrets values ('attest_required', 'true')");
    await start([A]); await start([A]);
    await start([A], { token: await token(unix(-60)) }); // utgången
    await start([A], { token: await token(unix(3600), 'fel-hemlighet') }); // förfalskad
    await start([A], { token: 'skräp' });
    expect(await live()).toEqual([]);
    for (let i = 0; i < 3; i++) await start([B], { token: await token(unix(3600)) });
    const b = await start([C, B]); await answer(b, C);
    await start([C]); await start([C]);
    expect(await live()).toEqual([{ venue_id: B, now_n: 3, wait_min: null, wait_n: 0 }]);
    await db.query("update app_secrets set value = 'false' where key = 'attest_required'");
    expect(Object.fromEntries((await live()).map((r) => [r.venue_id, r.now_n]))).toEqual({ [A]: 5, [B]: 3, [C]: 3 });
  });

  it('qbar_attest_ok: utan hemlighet aldrig giltig, och anon kan inte anropa den', async () => {
    const t = await token(unix(3600));
    const ok = async (x) => (await db.query('select qbar_attest_ok($1) ok', [x])).rows[0].ok;
    expect(await ok(t)).toBe(true);
    expect(await ok(null)).toBe(false);
    const s = (await db.query("delete from app_secrets where key = 'attest_secret' returning value")).rows[0].value;
    try { expect(await ok(t)).toBe(false); }
    finally { await db.query("insert into app_secrets values ('attest_secret', $1)", [s]); }
    await expect(asAnon(() => ok(t))).rejects.toThrow(/permission denied/);
  });
});

// En rapport från samma telefon, backdaterad.
const report = async (venue, ago, o = {}) => {
  const { rows } = await db.query(
    `insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, near_venue, expires_at)
     values ($1, 'x', 'short', $2, 5, 'initial', $3, now()) returning id`,
    [venue, o.user || 'u-test-telefon-belöning-1', o.near === undefined ? true : o.near]);
  await db.query('update reports set created_at = ' + ago + ' where id = $1', [rows[0].id]);
};

describe('venues_to_check', () => {
  it('ställen vars senaste rapport är 15–45 min gammal', async () => {
    await report(A, "now() - interval '20 minutes'", { user: 'u-test-telefon-check-01' });
    await report(B, "now() - interval '5 minutes'", { user: 'u-test-telefon-check-02' });
    await report(C, "now() - interval '50 minutes'", { user: 'u-test-telefon-check-03' });
    await report(D, "now() - interval '30 minutes'", { user: 'u-test-telefon-check-04' });
    await report(D, "now() - interval '10 minutes'", { user: 'u-test-telefon-check-05' });
    expect((await asAnon(() => db.query('select * from venues_to_check()'))).rows).toEqual([{ venue_id: A }]);
  });
});

describe('my_rewards', () => {
  it('räknar kvällar 06–06 med rapport vid stället, senaste 90 dagarna', async () => {
    await db.query("insert into venue_rewards (venue_id, needed, reward) values ($1, 2, 'En shot'), ($2, 3, 'Fri entré')", [A, B]);
    const day = (d, h) => `date_trunc('day', now() at time zone 'Europe/Stockholm') at time zone 'Europe/Stockholm'
                           - interval '${d} days' + interval '${h} hours'`;
    await report(A, day(3, 23));
    await report(A, day(2, 4)); // samma kväll
    expect((await db.query('select * from my_rewards($1)', ['u-test-telefon-belöning-1'])).rows)
      .toEqual([{ venue_id: A, nights: 1, needed: 2, reward: 'En shot', earned: false }]);
    await report(A, day(2, 7), { near: null }); // okänd plats räknas inte
    await report(A, day(2, 8), { near: false });
    await report(A, day(100, 22)); // för gammal
    await report(A, day(1, 22), { user: 'u-test-telefon-belöning-2' }); // någon annan
    await report(C, day(1, 22)); // ingen belöning där
    expect((await db.query('select nights from my_rewards($1)', ['u-test-telefon-belöning-1'])).rows).toEqual([{ nights: 1 }]);
    await report(A, day(2, 7));
    await report(B, day(1, 22));
    expect((await asAnon(() => db.query('select * from my_rewards($1)', ['u-test-telefon-belöning-1']))).rows
      .sort((x, y) => (x.venue_id < y.venue_id ? -1 : 1)))
      .toEqual([{ venue_id: A, nights: 2, needed: 2, reward: 'En shot', earned: true },
                { venue_id: B, nights: 1, needed: 3, reward: 'Fri entré', earned: false }].sort((x, y) => (x.venue_id < y.venue_id ? -1 : 1)));
    await expect(db.query('select * from my_rewards($1)', ['kort'])).rejects.toThrow(/ogiltigt id/);
  });
});

describe('behörigheter', () => {
  it('anon läser inga tabeller och når inte krogens funktioner; inloggad ser bara sin egen krogs rad', async () => {
    for (const t of ['queue_dwells', 'attest_keys', 'venue_views', 'venue_rewards', 'venue_beacons']) {
      await expect(asAnon(() => db.query('select * from ' + t))).rejects.toThrow(/permission denied/);
    }
    await expect(asAnon(() => db.query("select krog_set_reward(2, 'x', true)"))).rejects.toThrow(/permission denied/);
    await expect(asAnon(() => db.query("select krog_set_beacon(null, null, null)"))).rejects.toThrow(/permission denied/);
    await db.query("insert into venue_rewards (venue_id, needed, reward) values ($1, 2, 'x')", [A]);
    await db.exec('set role authenticated');
    try {
      expect((await db.query('select * from venue_rewards')).rows).toEqual([]);
      await expect(db.query("select krog_set_reward(2, 'x', true)")).rejects.toThrow(/inget avtal/);
    } finally { await db.exec('reset role'); }
    expect((await asAnon(() => db.query('select * from venue_rewards_public()'))).rows).toEqual([{ venue_id: A, needed: 2, reward: 'x' }]);
  });
});
