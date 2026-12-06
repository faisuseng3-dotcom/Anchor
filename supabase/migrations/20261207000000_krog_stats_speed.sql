-- Krogsidan laddade på 5 s när demon fick kö-sessioner: rutnätet räknade qbar_prior (alla 8 veckors takter, med
-- tidszonsräkning per takt) för var och en av 56 × 32 punkter. Tidigare kvällars takt beror bara på kvällen och timmen
-- (samma veckodag ±1 h; kvällens egna sessioner ligger alltid inom 12 h), så den räknas nu en gång per kväll och
-- timme i stället för per kvart: 4 gånger färre anrop, samma siffror.
-- Kör efter 20261206000000_krog_minutes_measured.sql.
begin;

-- Samma som i 20261206000000_krog_minutes_measured.sql; bara heat räknar qbar_prior per timme (pri).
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

commit;
