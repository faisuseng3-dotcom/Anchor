-- Köintervallen: nya etiketter (1–9, 10–24, 25–49, 50+) och gränser som följer dem, som AHEAD_BUCKETS i src/main.js.
--  1. qbar_bucket räknade gränserna från knapparnas mittvärden (5, 17, 37, 60): medianen av 0 och 5 är 2,5 och blev
--     "Ingen kö", så två ärliga rapporter gav "Ingen kö i kö". Nu etikettens nedre gräns: allt över 0 är minst 1–9.
--  2. qbar_estimate: samma etiketter, och oense rapporter säger "Oklart läge" i stället för "Går isär".
--  3. people_ahead tar bara emot knapparnas värden. Förut gick 0–200: ett direkt API-anrop med 3 hamnade mellan två
--     knappar. not valid: gamla rader kontrolleras inte, bara nya.
-- Kör den här FÖRE klienten med de nya etiketterna driftsätts, så att krogsidan och appen säger samma sak.
begin;

create or replace function public.qbar_bucket(n float8) returns int language sql immutable as $$
  select (n >= 1)::int + (n >= 10)::int + (n >= 25)::int + (n >= 50)::int;
$$;

-- Samma som i 20261122000000_report_hardening.sql; bara wait_text har nya etiketter.
create or replace function public.qbar_estimate(p_venue text, p_at timestamptz, p_prior float8,
  out ahead float8, out mins float8, out low int, out high int, out confirmed boolean, out is_full boolean,
  out fresh int, out wait_text text, out status text)
language plpgsql stable set search_path = public as $$
declare
  vals float8[]; all_a float8[]; all_who text[]; n int; mr float8; rate float8; spread float8; lo float8; hi float8;
  conflict boolean := false;
begin
  -- Basis: färska (<20 min) på plats, annars alla färska; utan färska den senaste (på plats om någon finns).
  with c as (
    select people_ahead::float8 a, created_at, created_at > p_at - interval '20 minutes' f,
           near_venue is distinct from false site, coalesce(net, reporter, id::text) who
      from reports
     where venue_id = p_venue and report_type = 'initial' and people_ahead is not null
       and created_at <= p_at and created_at > p_at - interval '45 minutes'
  )
  select coalesce((select array_agg(a) from c where f and site), (select array_agg(a) from c where f),
                  (select array[a] from c order by site desc, created_at desc limit 1)),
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
    when not confirmed then case when conflict then 'Oklart läge' when ahead = 0 then 'Ingen kö'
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

-- null (uppföljning utan antal, "Gav upp") går igenom: check släpper null.
alter table public.reports add constraint reports_people_ahead_buttons
  check (people_ahead in (0, 5, 17, 37, 60)) not valid;

commit;
