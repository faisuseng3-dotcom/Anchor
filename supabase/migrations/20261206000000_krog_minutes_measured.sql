-- Krogsidans kurva och rutnät: minuter bara där appen hade visat minuter. 20261203020000_minutes_need_rate.sql skickade
-- p_rate_known bara för "now"; kurvorna fick standardvärdet true och visade minuter ur startgissningen per venue.pace
-- ("8,5 min" i kurvan medan rutan sa "25–49 i kö"). Nu räknas tidigare kvällars takt per tidpunkt, och en punkt har
-- minuter bara när qbar_estimate gav minuttext (bekräftat och takten mätt i kväll eller tidigare kvällar).
-- Demon (qbar_demo_tick) får kö-sessioner, annars har den aldrig mätt takt och kurvan blir tom. Kör sedan
-- supabase/demo-krog.sql (inte mitt i en kväll), så att de tidigare kvällarna också har sessioner.
-- Kör efter 20261203020000_minutes_need_rate.sql och 20261118020000_krog_demo_tick.sql.
begin;

-- Samma som i 20261203020000_minutes_need_rate.sql; bara tonight, last_week och heat (punkten: shown).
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
        select extract(dow from d)::int wd, extract(hour from l)::int hr, avg(x.mins) avg_mins
          from generate_series(night - interval '56 days', night - interval '1 day', interval '1 day') d,
               generate_series(d + interval '20 hours', d + interval '27 hours 45 minutes', interval '15 minutes') l,
               lateral (select l at time zone 'Europe/Stockholm' t) tt,
               lateral qbar_prior(rates, starts, t, null) p(h),
               lateral (select y.mins, y.confirmed and y.wait_text not like '% i kö' shown
                          from qbar_estimate(v, t, coalesce(p.h, pace), p.h is not null) y) x
         where x.shown
         group by 1, 2 having count(distinct d) >= 2) h)
  );
end $$;

-- Samma som i 20261118020000_krog_demo_tick.sql, plus:
--  * kömätningen startar en kö-session, och nästa körning (10 min senare) följer upp den ett knappsteg lägre (37 → 17),
--    som demo-krog.sql. Då har demon mätt dörrtakt och kurvan minuter.
--  * demons rad återställs. Demokontots lösenord är enkelt (ägarens val 2026-12-06): det någon skriver där står kvar
--    högst 10 minuter.
create or replace function public.qbar_demo_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  local timestamp := now() at time zone 'Europe/Stockholm';
  night date := (local - interval '6 hours')::date;
  k int := floor(extract(epoch from local - (night + time '21:00')) / 600)::int; -- 10-minutersplats sedan 21:00
  lvl int := 1;
  p int := (extract(epoch from now())::bigint / 600 % 4)::int;
begin
  if not exists (select 1 from venue_accounts where venue_id = 'qbar-demo') then return; end if;
  if k between 0 and 35 then
    lvl := greatest(0, least(4, (array[0, 0, 0, 1, 1, 2, 3])[extract(dow from night)::int + 1]
                                + (array[-1, 0, 1, 1, 0, -1])[k / 6 + 1]));
  end if;
  insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, queue_session, near_venue,
                       expires_at)
  select 'qbar-demo', 'Qbar demo', (array['none', 'short', 'medium', 'long', 'long'])[qbar_bucket(a1) + 1], r.user_id, a1,
         'followup', r.queue_session, true, now()
    from (select user_id, queue_session, (array[0, 0, 5, 17, 37])[qbar_bucket(people_ahead) + 1] a1 from reports
           where venue_id = 'qbar-demo' and report_type = 'initial' and queue_session is not null
             and created_at > now() - interval '15 minutes'
           order by created_at desc limit 1) r
   where not exists (select 1 from reports f where f.queue_session = r.queue_session and f.report_type <> 'initial');
  insert into reports (venue_id, venue_name, queue_status, user_id, people_ahead, report_type, queue_session, near_venue,
                       expires_at)
  values ('qbar-demo', 'Qbar demo', (array['none', 'short', 'medium', 'long', 'long'])[lvl + 1], 'demo-krog-seed-' || p,
          (array[0, 5, 17, 37, 60])[lvl + 1], 'initial', case when lvl > 0 then 'demo-qs-' || md5(now()::text) end, true,
          now());
  insert into on_my_way (user_id, venue_id, expires_at)
  select 'demo-krog-omw-' || i, 'qbar-demo', now() + interval '30 minutes' from generate_series(1, 6) i
  on conflict (user_id) do update set expires_at = excluded.expires_at;
  insert into venue_notes (venue_id, entry, guestlist, tonight, updated_at)
  values ('qbar-demo', null, null, 'Demo: DJ 23:00', now())
  on conflict (venue_id) do update set entry = excluded.entry, guestlist = excluded.guestlist, tonight = excluded.tonight,
                                       updated_at = excluded.updated_at
   where (venue_notes.entry, venue_notes.guestlist, venue_notes.tonight)
         is distinct from (excluded.entry, excluded.guestlist, excluded.tonight);
end $$;
revoke all on function public.qbar_demo_tick() from public, anon, authenticated;

commit;
