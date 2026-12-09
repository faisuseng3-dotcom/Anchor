// Spärrarna i supabase/migrations/20261122000000_report_hardening.sql. Alla migreringar körs i ordning i en riktig Postgres
// (PGlite, i minnet), med det Supabase har som de använder: rollerna, auth, pg_cron (bara cron.schedule) och realtid.

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { VENUES, estimateWait, crowdText } from './harness.js';

const dir = new URL('../supabase/migrations/', import.meta.url);
const venuesSql = readFileSync(new URL('../supabase/venues.sql', import.meta.url), 'utf8');
let db;

const headers = (h) => db.query("select set_config('request.headers', $1, false)", [h ? JSON.stringify(h) : '']);
let seq = 0;
// En kömätning från en ny telefon (nytt user_id, så spärren per id slår inte till).
const report = (venue, extra = {}) => db.query(
  `insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, queue_session, net, expires_at)
   values ($1, $2, 'short', $3, 5, $4, $5, $6, now()) returning venue_name, net, reporter`,
  [venue, extra.name || 'fritext', 'u-test-telefon-' + String(++seq).padStart(8, '0'), extra.type || 'initial',
   extra.session || null, extra.net || null]).then((r) => r.rows[0]);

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
    // pg_cron finns inte i PGlite; cron.schedule ovan räcker för migreringarna.
    await db.exec(readFileSync(new URL(f, dir), 'utf8').replace('create extension if not exists pg_cron;', ''));
  }
  await db.exec(venuesSql);
}, 60000);

beforeEach(async () => {
  await db.exec('delete from reports; delete from report_ip_log; delete from on_my_way; delete from push_subscriptions; delete from crowd_entries;');
  await headers(null);
});

describe('venues', () => {
  it('venues.sql har samma ställen som VENUES, plus demon (kör node scripts/venue-names.mjs)', () => {
    const ids = [...venuesSql.matchAll(/^ {2}\('((?:[^']|'')*)'/gm)].map((m) => m[1].replace(/''/g, "'"));
    expect(ids.sort()).toEqual([...VENUES.map((v) => v.id), 'qbar-demo'].sort());
  });

  it('okänt ställe nekas, och namnet tas ur venues i stället för klientens fritext', async () => {
    await expect(report('finns-inte')).rejects.toThrow(/unknown_venue/);
    expect((await report('berns', { name: '<script>' })).venue_name).toBe(VENUES.find((v) => v.id === 'berns').name);
  });

  it('för långt queue_session nekas', async () => {
    await expect(report('berns', { session: 'qs-' + 'x'.repeat(40) })).rejects.toThrow(/reports_queue_session_len/);
  });
});

describe('IP-spärren', () => {
  it('utan headers (SQL-editorn, pg_cron) ingen spärr och inget nät', async () => {
    expect((await report('berns')).net).toBeNull();
  });

  it('ett API-anrop utan IP-adress nekas', async () => {
    await headers({ 'user-agent': 'x' });
    await expect(report('berns')).rejects.toThrow(/ip_required/);
  });

  it('x-forwarded-for: den sista posten räknas, den klienten själv kan skriva först gör det inte', async () => {
    await headers({ 'x-forwarded-for': '1.1.1.1, 9.9.9.9' });
    const a = await report('berns');
    await headers({ 'x-forwarded-for': '2.2.2.2,9.9.9.9' });
    const b = await report('berns');
    expect(a.net).toMatch(/^[0-9a-f]{10}$/);
    expect(b.net).toBe(a.net);
    await headers({ 'cf-connecting-ip': '3.3.3.3', 'x-forwarded-for': '9.9.9.9' });
    expect((await report('berns')).net).not.toBe(a.net); // cf-connecting-ip går först
  });

  it('högst 2 kömätningar per nät och ställe; klientens eget net skrivs över', async () => {
    await headers({ 'cf-connecting-ip': '4.4.4.4' });
    const a = await report('berns', { net: 'falskt' });
    expect(a.net).not.toBe('falskt');
    await report('berns');
    await expect(report('berns')).rejects.toThrow(/venue_ip_limited/);
    await report('kristall'); // ett annat ställe går bra
  });
});

describe('kö-sessioner', () => {
  it('en kömätning kan inte ta en annans queue_session', async () => {
    await report('berns', { session: 'qs-a' });
    await expect(report('berns', { session: 'qs-a' })).rejects.toThrow(/session_taken/);
  });
});

describe('överens per nät', () => {
  // Raderna läggs in förbi reports_guard, med valt nät och tid.
  async function load(rows) {
    await db.exec('alter table reports disable trigger user');
    for (const r of rows) {
      await db.query(`insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, near_venue,
        reporter, net, created_at, expires_at) values ('berns', 'Berns', 'long', 'x', $1, 'initial', true, $2, $3, $4, now() + interval '45 minutes')`,
        [r.people_ahead, r.reporter, r.net, r.created_at]);
    }
    await db.exec('alter table reports enable trigger user');
  }
  const rows = (nets) => nets.map((net, i) => ({ venue_id: 'berns', report_type: 'initial', people_ahead: 37, near_venue: true,
    reporter: 'p' + i, net, created_at: new Date(Date.now() - (5 + i) * 60000).toISOString() }));

  for (const [what, nets, want] of [
    ['tre id från samma nät är en person', ['n1', 'n1', 'n1'], false],
    ['tre nät är tre personer', ['n1', 'n2', 'n3'], true],
    ['gamla rader utan nät räknas per telefon', [null, null, null], true]
  ]) {
    it(what + ', i appen och i qbar_estimate', async () => {
      const rs = rows(nets);
      await load(rs);
      const sql = (await db.query("select confirmed from qbar_estimate('berns', now(), 2)")).rows[0];
      expect(sql.confirmed).toBe(want);
      expect(estimateWait('berns', rs, Date.now(), null).confirmed).toBe(want);
    });
  }

  it('anon läser net, som reporter', async () => {
    await load(rows(['n1']));
    await db.exec('set role anon');
    try { expect((await db.query('select net from reports')).rows).toEqual([{ net: 'n1' }]); }
    finally { await db.exec('reset role'); }
  });

  it('qbar_notify_estimate: en kort rapport efter bekräftad kö ändrar inte statusen; ensam är den "few", inte short', async () => {
    await load(rows(['n1', 'n2', 'n3']));
    const at = new Date().toISOString();
    await load([{ people_ahead: 5, reporter: 'ny', net: 'n9', created_at: at }]);
    const e = (await db.query("select * from qbar_notify_estimate('berns', 'normal', $1)", [at])).rows[0];
    expect(e).toMatchObject({ prev_status: 'medium', status: 'medium', confirmed: true }); // 37 framför, takt 2/min
    await db.exec("delete from reports where reporter <> 'ny'");
    const lone = (await db.query("select * from qbar_notify_estimate('berns', 'normal', $1)", [at])).rows[0];
    expect(lone).toMatchObject({ prev_status: null, status: 'few', confirmed: false, wait_text: '1–9 i kö' });
  });
});

describe('läsning och antal', () => {
  const insert = (ahead, status, user = 'u-test-telefon-' + String(++seq).padStart(8, '0')) => db.query(
    `insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, queue_session, expires_at)
     values ('berns', 'x', $1, $2, $3, 'initial', 'qs-' || $2, now()) returning id`, [status, user, ahead]);

  it('en kömätning utan antal nekas, och "Ingen kö" måste vara 0 framför', async () => {
    await expect(insert(null, 'long')).rejects.toThrow(/ahead_required/);
    await expect(insert(5, 'none')).rejects.toThrow(/status_mismatch/);
    await expect(insert(0, 'long')).rejects.toThrow(/status_mismatch/);
    await insert(0, 'none');
  });

  it('people_ahead tar bara knapparnas värden; 0 och 5 ger "1–9 i kö", inte "Ingen kö i kö"', async () => {
    await expect(insert(3, 'short')).rejects.toThrow(/reports_people_ahead_buttons/);
    await expect(insert(200, 'long')).rejects.toThrow(/reports_people_ahead_buttons/);
    await insert(0, 'none');
    await insert(5, 'short');
    expect((await db.query("select wait_text from qbar_estimate('berns', now(), 2)")).rows[0].wait_text).toBe('1–9 i kö');
  });

  it('anon läser bara aktiva rader; historiken utan reporter, den egna bara med id:t', async () => {
    const me = 'u-test-telefon-gammal0001';
    await insert(17, 'short', me);
    await db.exec("update reports set expires_at = now() - interval '1 minute'"); // utgången, som en rapport från igår
    await db.exec('set role anon');
    try {
      expect((await db.query('select reporter from reports')).rows).toEqual([]);
      const hist = (await db.query('select * from report_history()')).rows;
      expect(hist).toHaveLength(1);
      expect(hist[0]).not.toHaveProperty('reporter');
      expect((await db.query('select venue_id from my_reports($1)', [me])).rows).toEqual([{ venue_id: 'berns' }]);
      expect((await db.query("select * from my_reports('kort')")).rows).toEqual([]);
    } finally { await db.exec('reset role'); }
  });
});

describe('på väg och notiser', () => {
  it('start_on_my_way tar bara kända ställen; stop_on_my_way rör inte demons korta id', async () => {
    await expect(db.query("select start_on_my_way('u-test-telefon-xxxxxxxx', 'finns-inte', 10)")).rejects.toThrow(/ogiltigt anrop/);
    await db.query("select start_on_my_way('u-test-telefon-xxxxxxxx', 'berns', 10)");
    await db.exec("insert into on_my_way values ('demo-krog-omw-1', 'qbar-demo', now() + interval '1 hour')");
    await db.query("select stop_on_my_way('demo-krog-omw-1')");
    await db.query("select stop_on_my_way('u-test-telefon-xxxxxxxx')");
    expect((await db.query('select user_id from on_my_way')).rows).toEqual([{ user_id: 'demo-krog-omw-1' }]);
  });

  it('save_push_subscription sparar högst 50 ställen', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => 'v' + i);
    await db.query("select save_push_subscription('https://web.push.apple.com/x', 'p', 'a', 'u', $1)", [ids]);
    expect((await db.query('select cardinality(venue_ids) n from push_subscriptions')).rows[0].n).toBe(50);
  });
});

describe('publiken (20261209000000_crowd.sql)', () => {
  const user = (i) => 'u-test-publik-' + String(i).padStart(8, '0');
  // En kö-session förbi reports_guard: kömätning för `queued` min sedan, "inne" för `entered` min sedan.
  async function inne(u, venue, { queued = 10, entered = 1, near = true } = {}) {
    const session = 'qs-publik-' + (++seq);
    await db.exec('alter table reports disable trigger user');
    for (const [type, mins, ahead] of [['initial', queued, 17], ['entered', entered, 0]]) {
      await db.query(`insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, queue_session,
        near_venue, created_at, expires_at) values ($1, 'x', 'short', $2, $3, $4, $5, $6, now() - make_interval(mins => $7), now())`,
        [venue, u, ahead, type, session, near, mins]);
    }
    await db.exec('alter table reports enable trigger user');
    return session;
  }
  const add = (u, session, g) => db.query('select crowd_add($1, $2, $3)', [u, session, g]);
  const counted = async () => (await db.query('select venue_id, gender from crowd_entries order by venue_id, gender')).rows;
  const put = (venue, gender, n, minsAgo = 5) => db.query(
    `insert into crowd_entries (venue_id, gender, token, created_at)
     select $1, $2, md5(random()::text), now() - make_interval(mins => $4) from generate_series(1, $3)`, [venue, gender, n, minsAgo]);
  const mix = async () => (await db.query('select * from crowd_mix()')).rows;

  it('en röst kräver ett eget "inne" efter en kö vid stället: nära, minst 2 min i kön, inne senaste 5 min', async () => {
    await add(user(1), await inne(user(1), 'berns'), 'm');
    await add(user(2), await inne(user(2), 'berns', { near: null }), 'k'); // okänd plats
    await add(user(3), await inne(user(3), 'berns', { queued: 2, entered: 1 }), 'k'); // 1 min i kön
    await add(user(4), await inne(user(4), 'berns', { entered: 6 }), 'k'); // "inne" för gammalt
    await add(user(5), await inne(user(1), 'kristall'), 'k'); // någon annans session
    expect(await counted()).toEqual([{ venue_id: 'berns', gender: 'm' }]);
    await expect(add(user(1), 'qs-x', 'kvinna')).rejects.toThrow(/ogiltigt anrop/);
  });

  it('en telefon räknas en gång per ställe och timme; Radera min data tar rösterna', async () => {
    await add(user(1), await inne(user(1), 'berns'), 'm');
    await add(user(1), await inne(user(1), 'berns', { queued: 9 }), 'm');
    await add(user(1), await inne(user(1), 'kristall'), 'm');
    await add(user(2), await inne(user(2), 'berns'), 'k');
    expect(await counted()).toHaveLength(3);
    await db.query('select delete_my_data($1)', [user(1)]);
    expect(await counted()).toEqual([{ venue_id: 'berns', gender: 'k' }]);
  });

  it('crowd_mix: inget under 10 rapporter senaste timmen; icke-binära räknas först från 5', async () => {
    await put('berns', 'm', 5); await put('berns', 'k', 4); await put('berns', 'x', 1); await put('berns', 'k', 3, 61);
    expect(await mix()).toEqual([]); // 9 + en icke-binär, som inte räknas; tre äldre än en timme
    await put('berns', 'k', 1);
    expect(await mix()).toEqual([{ venue_id: 'berns', men: 5, women: 5, nonbinary: 0 }]);
    await put('berns', 'x', 4);
    expect(await mix()).toEqual([{ venue_id: 'berns', men: 5, women: 5, nonbinary: 5 }]);
  });

  it('anon når bara summorna', async () => {
    await put('berns', 'm', 10);
    await db.exec('set role anon');
    try {
      await expect(db.query('select gender from crowd_entries')).rejects.toThrow(/permission denied/);
      expect(await mix()).toHaveLength(1);
    } finally { await db.exec('reset role'); }
  });

  it('texten: procenten blir 100 och säger vad den bygger på', () => {
    expect(crowdText({ men: 12, women: 10, nonbinary: 0 }))
      .toEqual(['Publik: 55% män / 45% kvinnor', 'Baserat på 22 frivilliga rapporter senaste timmen']);
    expect(crowdText({ men: 9, women: 14, nonbinary: 5 })[0]).toBe('Publik: 32% män / 50% kvinnor / 18% icke-binära');
  });
});
