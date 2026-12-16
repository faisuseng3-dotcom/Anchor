-- Dörräknaren och kalibreringen (docs/KOMATNING.md avsnitt 3 och 4).
--  1. door_ticks: krogen räknar insläppta i krog.html (door_tick). Med ≥5 tick senaste 15 min väger dörrens takt
--     (n / 15 personer/min) 3 i takten och räknas som mätt takt: minuter får visas.
--  2. venue_calibration: nattligt (pg_cron qbar-kalibrering) kvoten uppmätt kötid (queue_dwells) / modellens minuter
--     vid köstarten, median per ställe, ≥5 mätningar senaste 56 dagarna, inom 0,5–2. Minuterna gånger faktorn.
--  3. qbar_estimate läser båda (samma som estimateWait i src/main.js; tests/krog.test.js larmar om de glider isär).
--     qbar_notify_estimate och venue_stats anropar qbar_estimate och följer med.
--  4. venue_stats får measured (kvällens kömätningar på stället) och door (dörräknaren nu).
-- Kör efter 20261215000000_queue_dwells.sql.
begin;

-- ── Dörräknaren ─────────────────────────────────────────────────────────────
create table public.door_ticks (
  id       bigint generated always as identity primary key,
  venue_id text not null,
  at       timestamptz not null default now()
);
create index door_ticks_venue_at on public.door_ticks (venue_id, at);
alter table public.door_ticks enable row level security;
revoke all on public.door_ticks from anon, authenticated;

-- +1: en person in, högst ett tick per 1,5 s (en skriptad räknare ska inte kunna fylla på). −1: ångra, tar bort senaste
-- ticket från de senaste 5 min (inget att ångra: inget händer). Returnerar antalet tick senaste 15 min, som krogsidan visar.
create function public.door_tick(p_delta int) returns int
language plpgsql security definer set search_path = public as $$
declare v text := krog_venue(); n int;
begin
  if v is null then raise exception 'inget avtal'; end if;
  if p_delta is null or p_delta not in (1, -1) then raise exception 'ogiltigt anrop'; end if;
  if p_delta = 1 then
    perform pg_advisory_xact_lock(hashtext('door_tick:' || v)); -- två samtidiga anrop ser varandras tick
    if exists (select 1 from door_ticks where venue_id = v and at > clock_timestamp() - interval '1.5 seconds') then
      raise exception 'too_fast';
    end if;
    insert into door_ticks (venue_id, at) values (v, clock_timestamp());
  else
    delete from door_ticks where id = (select id from door_ticks where venue_id = v and at > now() - interval '5 minutes'
                                        order by at desc, id desc limit 1);
  end if;
  select count(*) into n from door_ticks where venue_id = v and at > now() - interval '15 minutes';
  return n;
end $$;

-- Ställen vars dörräknare har ≥5 tick senaste 15 min (samma fönster och gräns som qbar_estimate).
create function public.door_rates() returns table (venue_id text, rate float8, n int)
language sql stable security definer set search_path = public as $$
  select t.venue_id, count(*)::float8 / 15, count(*)::int from door_ticks t
   where t.at > now() - interval '15 minutes' group by t.venue_id having count(*) >= 5;
$$;

-- ── Kalibreringen ───────────────────────────────────────────────────────────
create table public.venue_calibration (
  venue_id   text primary key,
  factor     float8 not null check (factor between 0.5 and 2),
  n          int not null,
  updated_at timestamptz not null default now()
);
alter table public.venue_calibration enable row level security;
revoke all on public.venue_calibration from anon, authenticated;

create function public.venue_calibration_public() returns table (venue_id text, factor float8)
language sql stable security definer set search_path = public as $$
  select c.venue_id, c.factor from venue_calibration c;
$$;

-- Samma som i 20261203020000_minutes_need_rate.sql; plus dörräknaren i takten och kalibreringsfaktorn.
create or replace function public.qbar_estimate(p_venue text, p_at timestamptz, p_prior float8, p_rate_known boolean default true,
  out ahead float8, out mins float8, out low int, out high int, out confirmed boolean, out is_full boolean,
  out fresh int, out wait_text text, out status text)
language plpgsql stable set search_path = public as $$
declare
  vals float8[]; all_a float8[]; all_who text[]; n int; mr float8; rate float8; spread float8; lo float8; hi float8;
  conflict boolean := false; dn int; door float8; cal float8;
begin
  -- Basis: färska (<20 min) med position vid stället, annars färska på okänd plats eller vid stället, annars alla färska;
  -- utan färska den senaste (med position vid stället om någon finns, sedan okänd plats).
  with c as (
    select people_ahead::float8 a, created_at, created_at > p_at - interval '20 minutes' f,
           near_venue is true sure, near_venue is distinct from false site, coalesce(net, reporter, id::text) who
      from reports
     where venue_id = p_venue and report_type = 'initial' and people_ahead is not null
       and created_at <= p_at and created_at > p_at - interval '45 minutes'
  )
  select coalesce((select array_agg(a) from c where f and sure), (select array_agg(a) from c where f and site),
                  (select array_agg(a) from c where f),
                  (select array[a] from c order by sure desc, site desc, created_at desc limit 1)),
         (select count(*) from c where f), (select array_agg(a) from c), (select array_agg(who) from c)
    into vals, fresh, all_a, all_who;
  if vals is null then return; end if;

  select percentile_cont(0.5) within group (order by v) into ahead from unnest(vals) v;
  select count(*), percentile_cont(0.5) within group (order by r.rate) into n, mr
    from qbar_rates(p_venue, p_at - interval '45 minutes', p_at) r;
  -- Dörräknaren: ≥5 tick senaste 15 min (door_rates).
  select count(*) into dn from door_ticks where venue_id = p_venue and at > p_at - interval '15 minutes' and at <= p_at;
  door := case when dn >= 5 then dn::float8 / 15 end;
  rate := case when n > 0 then (n * mr + 2 * p_prior) / (n + 2) else p_prior end;
  -- Dörren kläms till 0,5–2× takten utan den: krogen kan inte ensam styra sin väntetid. Samma i estimateWait.
  if door is not null then
    rate := (n * coalesce(mr, 0) + 3 * least(2 * rate, greatest(0.5 * rate, door)) + 2 * p_prior) / (n + 3 + 2);
  end if;
  -- Kalibreringen delar takten, som i estimateWait: minuter och intervall följer med.
  select c.factor into cal from venue_calibration c where c.venue_id = p_venue;
  rate := rate / coalesce(cal, 1);
  select count(distinct w) >= 3 into confirmed from unnest(all_a, all_who) x(a, w) where qbar_bucket(a) = qbar_bucket(ahead);
  is_full := false; mins := 0; low := 0; high := 0;

  if ahead > 0 then
    is_full := n >= 2 and mr < 0.3 and ahead >= 10;
    mins := ahead / rate;
    spread := case when n >= 3 then 0.2 else 0.35 end;
    -- floor(x + 0.5) = JavaScripts Math.round; round() på float8 avrundar till jämnt.
    low := floor(mins * (1 - spread) / 5 + 0.5) * 5;
    high := greatest(5, floor(mins * (1 + spread) / 5 + 0.5) * 5);
    select min(v), max(v) into lo, hi from unnest(vals) v;
    conflict := qbar_bucket(hi) - qbar_bucket(lo) >= 2;
    if conflict then
      low := least(low, floor(lo / rate / 5 + 0.5) * 5);
      high := greatest(high, floor(hi / rate / 5 + 0.5) * 5);
    end if;
  end if;

  -- Dörräknaren är mätt takt: minuter får visas utan tidigare kvällar.
  wait_text := case
    when not confirmed or (n = 0 and door is null and not p_rate_known) then case when conflict then 'Oklart läge' when ahead = 0 then 'Ingen kö'
      else (array['Ingen kö', '1–9', '10–24', '25–49', '50+'])[qbar_bucket(ahead) + 1] || ' i kö' end
    when is_full then 'Fullt'
    when ahead = 0 then 'Ingen kö'
    when high <= 5 then '<5 min'
    when high > 60 then low || '+ min'
    when low < 5 then '<' || high || ' min'
    when low = high then '~' || low || ' min'
    else low || '–' || high || ' min' end;
  status := case when not confirmed then 'few' when is_full then 'long' when ahead = 0 then 'none'
    when mins < 18 then 'short' when mins < 30 then 'medium' else 'long' end;
end $$;

-- Nattligt. Räknade mätningar som i queue_live (entydigt ställe, inte gästlista, bekräftad/attesterad eller attestering
-- avslagen), utfall 'in' och 5–60 min, startade senaste 56 dagarna. Modellens minuter vid starten med tidigare
-- kvällars takt; utan den bara ställen med avtal (venue_accounts.pace), annars är startgissningen okänd här.
-- Tabellen töms först så att qbar_estimate räknar utan den gamla faktorn; allt i samma transaktion, läsarna ser
-- den gamla tills jobbet är klart.
create function public.qbar_calibrate() returns void
language sql security definer set search_path = public as $$
  delete from venue_calibration;
  insert into venue_calibration (venue_id, factor, n)
  with d as (
    select q.venue_id, q.started_at, q.still_min from queue_dwells q
     where q.venue_id is not null and not q.guest and q.outcome = 'in' and q.still_min between 5 and 60
       and q.started_at > now() - interval '56 days'
       and (q.confirmed or q.attested or coalesce((select value from app_secrets where key = 'attest_required'), '') <> 'true')
  ), v as (
    select dv.venue_id, r.rates, r.starts,
           (select case a.pace when 'slow' then 1.0 when 'fast' then 3.0 else 2.0 end -- PACE_RATE
              from venue_accounts a where a.venue_id = dv.venue_id limit 1) pace
      from (select distinct venue_id from d) dv,
           lateral (select array_agg(x.rate) rates, array_agg(x.started_at) starts
                      from qbar_rates(dv.venue_id, now() - interval '64 days', now()) x) r
  )
  select d.venue_id, least(2, greatest(0.5, percentile_cont(0.5) within group (order by d.still_min / e.mins))), count(*)
    from d join v using (venue_id),
         lateral qbar_prior(v.rates, v.starts, d.started_at, null) p(h),
         lateral qbar_estimate(d.venue_id, d.started_at, coalesce(p.h, v.pace), true) e
   where coalesce(p.h, v.pace) is not null and e.mins > 0
   group by d.venue_id having count(*) >= 5;
$$;

-- Dörrens tick behövs för krogsidans kurvor (8 veckor bakåt), inte längre.
select cron.schedule('qbar-kalibrering', '15 6 * * *', $$
  delete from public.door_ticks where at < now() - interval '64 days';
  select public.qbar_calibrate();
$$);

-- ── Krogsidan ───────────────────────────────────────────────────────────────
-- Samma som i 20261207000000_krog_stats_speed.sql; plus measured och door. Stället ser bara sina egna summor, så
-- ingen gräns på 3 nät som i queue_live.
create or replace function public.venue_stats() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v text; pace float8; rates float8[]; starts timestamptz[];
  night timestamp := ((now() - interval '6 hours') at time zone 'Europe/Stockholm')::date; -- kvällens datum, 00:00
  night_start timestamptz := (night + interval '6 hours') at time zone 'Europe/Stockholm';
  e record; omw int; hist float8;
begin
  select a.venue_id, case a.pace when 'slow' then 1.0 when 'fast' then 3.0 else 2.0 end -- PACE_RATE
    into v, pace from venue_accounts a where a.venue_id = krog_venue() limit 1;
  if v is null then raise exception 'inget avtal'; end if;

  select array_agg(r.rate), array_agg(r.started_at) into rates, starts
    from qbar_rates(v, now() - interval '8 weeks', now()) r;
  hist := qbar_prior(rates, starts, now(), null);
  select * into e from qbar_estimate(v, now(), coalesce(hist, pace), hist is not null);
  select count(*) into omw from on_my_way where venue_id = v and expires_at > now();

  return json_build_object(
    'venue_id', v,
    'now', case when e.ahead is not null then json_build_object('text', e.wait_text, 'status', e.status, 'fresh', e.fresh) end,
    'on_way', case when omw >= 3 then omw end,
    'reports_tonight', (select count(*) from reports where venue_id = v and report_type = 'initial'
                          and created_at >= night_start),
    'reports_last_week', (select count(*) from reports where venue_id = v and report_type = 'initial'
                            and created_at >= night_start - interval '7 days' and created_at <= now() - interval '7 days'),
    -- Kömätningarna, räknade som i queue_live. now_n: olika nät med pågående mätning startad <60 min sedan. wait_min:
    -- viktad median (bekräftade två gånger) av 'in' 5–60 min avslutade <45 min sedan. in_share: andelen 'in' av
    -- kvällens avslutade 'in'/'left'.
    'measured', (
      with d as (
        select * from queue_dwells q
         where q.venue_id = v and not q.guest and q.started_at >= least(night_start, now() - interval '60 minutes')
           and (q.confirmed or q.attested or coalesce((select value from app_secrets where key = 'attest_required'), '') <> 'true')
      )
      select json_build_object(
        'now_n', (select count(distinct net) from d where ended_at is null and started_at > now() - interval '60 minutes'),
        'tonight_n', (select count(*) from d where started_at >= night_start),
        'wait_min', (select round(percentile_cont(0.5) within group (order by x.still_min))::int
                       from d x, generate_series(1, case when x.confirmed then 2 else 1 end)
                      where x.outcome = 'in' and x.still_min between 5 and 60 and x.ended_at > now() - interval '45 minutes'),
        'in_share', (select round((count(*) filter (where outcome = 'in'))::numeric / nullif(count(*), 0), 2)
                       from d where started_at >= night_start and outcome in ('in', 'left')))),
    -- Dörräknaren senaste 15 min; takten från 5 tick, som door_rates.
    'door', (select json_build_object('rate', case when count(*) >= 5 then count(*)::float8 / 15 end, 'n', count(*))
               from door_ticks where venue_id = v and at > now() - interval '15 minutes'),
    -- Minuter var 15:e minut 20:00–03:00 (29 punkter, null utan minuter). I kväll bara fram till nu.
    'tonight', (select json_agg(case when x.shown then round(x.mins::numeric, 1) end order by t)
        from generate_series(night + interval '20 hours', night + interval '27 hours', interval '15 minutes') l,
             lateral (select l at time zone 'Europe/Stockholm' t) tt,
             lateral qbar_prior(rates, starts, t, null) p(h), -- i from: en gång per punkt, inte en gång per användning
             lateral (select y.mins, y.confirmed and y.wait_text not like '% i kö' shown
                        from qbar_estimate(v, t, coalesce(p.h, pace), p.h is not null) y) x
       where t <= now()),
    'last_week', (select json_agg(case when x.shown then round(x.mins::numeric, 1) end order by t)
        from generate_series(night - interval '7 days' + interval '20 hours', night - interval '7 days' + interval '27 hours',
                             interval '15 minutes') l,
             lateral (select l at time zone 'Europe/Stockholm' t) tt,
             lateral qbar_prior(rates, starts, t, null) p(h),
             lateral (select y.mins, y.confirmed and y.wait_text not like '% i kö' shown
                        from qbar_estimate(v, t, coalesce(p.h, pace), p.h is not null) y) x),
    -- Snitt per kvällens veckodag (0 = söndag) och timme. Ett snitt av en enda kväll är ingen vana: minst två kvällar.
    'heat', (select json_agg(json_build_object('dow', wd, 'hour', hr, 'mins', round(avg_mins::numeric),
               'status', case when avg_mins = 0 then 'none' when avg_mins < 18 then 'short'
                              when avg_mins < 30 then 'medium' else 'long' end)) from (
        with pts as (
          select d, l, l at time zone 'Europe/Stockholm' t
            from generate_series(night - interval '56 days', night - interval '1 day', interval '1 day') d,
                 generate_series(d + interval '20 hours', d + interval '27 hours 45 minutes', interval '15 minutes') l
        ), pri as materialized ( -- en gång per kväll och timme, inte per kvart
          select hh, qbar_prior(rates, starts, hh, null) h from (select distinct date_trunc('hour', t) hh from pts) z
        )
        select extract(dow from d)::int wd, extract(hour from l)::int hr, avg(x.mins) avg_mins
          from pts join pri p on p.hh = date_trunc('hour', pts.t),
               lateral (select y.mins, y.confirmed and y.wait_text not like '% i kö' shown
                          from qbar_estimate(v, pts.t, coalesce(p.h, pace), p.h is not null) y) x
         where x.shown
         group by 1, 2 having count(distinct d) >= 2) h)
  );
end $$;

revoke all on function public.door_tick(int), public.door_rates(), public.venue_calibration_public(),
  public.qbar_calibrate() from public, anon, authenticated;
grant execute on function public.door_tick(int) to authenticated;
grant execute on function public.door_rates(), public.venue_calibration_public() to anon, authenticated;

commit;
