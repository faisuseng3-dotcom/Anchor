-- Minuter bara när dörrens takt är mätt: i kväll (qbar_rates) eller tidigare kvällar (qbar_prior hittade ≥3). Med bara
-- startgissningen per venue.pace blev 25–49 framför "~12 min" utan att någon mätt dörren; då är texten antalet
-- ("25–49 i kö"), som när färre än 3 är överens. Statusen (färgen) räknas som förut. Samma regel som estimateText i
-- src/main.js; tests/krog.test.js larmar om de glider isär.
--  1. qbar_estimate får p_rate_known (default true: kurvorna i venue_stats läser bara minuterna). Den gamla versionen
--     med tre argument tas bort, annars är ett anrop med tre argument tvetydigt.
--  2. venue_stats och qbar_notify_estimate skickar om startgissningen kom ur tidigare kvällar.
-- Kör efter 20261203000000_notify_estimate.sql och 20261203010000_near_venue_sure.sql, samtidigt som klienten.
begin;

drop function public.qbar_estimate(text, timestamptz, float8);

-- Samma som i 20261203010000_near_venue_sure.sql; bara wait_text tar hänsyn till p_rate_known.
create function public.qbar_estimate(p_venue text, p_at timestamptz, p_prior float8, p_rate_known boolean default true,
  out ahead float8, out mins float8, out low int, out high int, out confirmed boolean, out is_full boolean,
  out fresh int, out wait_text text, out status text)
language plpgsql stable set search_path = public as $$
declare
  vals float8[]; all_a float8[]; all_who text[]; n int; mr float8; rate float8; spread float8; lo float8; hi float8;
  conflict boolean := false;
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
  rate := case when n > 0 then (n * mr + 2 * p_prior) / (n + 2) else p_prior end;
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

  wait_text := case
    when not confirmed or (n = 0 and not p_rate_known) then case when conflict then 'Oklart läge' when ahead = 0 then 'Ingen kö'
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

revoke all on function public.qbar_estimate(text, timestamptz, float8, boolean) from public, anon, authenticated;

-- Samma som i 20261118000000_krog.sql; bara "now" skickar om takten är känd.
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
    -- Minuter var 15:e minut 20:00–03:00 (29 punkter, null utan minuter). I kväll bara fram till nu.
    'tonight', (select json_agg(case when x.confirmed then round(x.mins::numeric, 1) end order by t)
        from generate_series(night + interval '20 hours', night + interval '27 hours', interval '15 minutes') l,
             lateral (select l at time zone 'Europe/Stockholm' t) tt,
             lateral qbar_estimate(v, t, qbar_prior(rates, starts, t, pace)) x
       where t <= now()),
    'last_week', (select json_agg(case when x.confirmed then round(x.mins::numeric, 1) end order by t)
        from generate_series(night - interval '7 days' + interval '20 hours', night - interval '7 days' + interval '27 hours',
                             interval '15 minutes') l,
             lateral (select l at time zone 'Europe/Stockholm' t) tt,
             lateral qbar_estimate(v, t, qbar_prior(rates, starts, t, pace)) x),
    -- Snitt per kvällens veckodag (0 = söndag) och timme. Ett snitt av en enda kväll är ingen vana: minst två kvällar.
    'heat', (select json_agg(json_build_object('dow', wd, 'hour', hr, 'mins', round(avg_mins::numeric),
               'status', case when avg_mins = 0 then 'none' when avg_mins < 18 then 'short'
                              when avg_mins < 30 then 'medium' else 'long' end)) from (
        select extract(dow from d)::int wd, extract(hour from l)::int hr, avg(x.mins) avg_mins
          from generate_series(night - interval '56 days', night - interval '1 day', interval '1 day') d,
               generate_series(d + interval '20 hours', d + interval '27 hours 45 minutes', interval '15 minutes') l,
               lateral (select l at time zone 'Europe/Stockholm' t) tt,
               lateral qbar_estimate(v, t, qbar_prior(rates, starts, t, pace)) x
         where x.confirmed
         group by 1, 2 having count(distinct d) >= 2) h)
  );
end $$;

-- Samma som i 20261203000000_notify_estimate.sql; bara texten vet om takten är känd.
create or replace function public.qbar_notify_estimate(p_venue text, p_pace text, p_at timestamptz,
  out ahead float8, out confirmed boolean, out wait_text text, out status text, out prev_status text)
language plpgsql stable set search_path = public as $$
declare
  pace float8 := case p_pace when 'slow' then 1.0 when 'fast' then 3.0 else 2.0 end; -- PACE_RATE
  rates float8[]; starts timestamptz[]; hist float8; e record;
begin
  select array_agg(r.rate), array_agg(r.started_at) into rates, starts
    from qbar_rates(p_venue, p_at - interval '8 weeks', p_at) r;
  hist := qbar_prior(rates, starts, p_at, null);
  select * into e from qbar_estimate(p_venue, p_at, coalesce(hist, pace), hist is not null);
  ahead := e.ahead; confirmed := e.confirmed; wait_text := e.wait_text; status := e.status;
  select x.status into prev_status from qbar_estimate(p_venue, p_at - interval '1 millisecond', coalesce(hist, pace)) x;
end $$;

commit;
