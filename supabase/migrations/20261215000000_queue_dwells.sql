-- Kömätningen (docs/KOMATNING.md avsnitt 3): telefonen (ios/App/App/QueueDetect.swift) mäter kön live med ett slumpat
-- id per kö, inte per telefon. Ingen position och inget user_id; nätkoden (som i reports) nollas efter 24 h.
-- Plus visningar, krogens belöningar och sändare, och App Attest-kontrollen.
begin;

-- ── Kömätningar ─────────────────────────────────────────────────────────────
create table if not exists public.queue_dwells (
  id         uuid primary key,
  venue_id   text,                      -- null tills stället är entydigt (en kandidat eller svar)
  candidates text[] not null,
  started_at timestamptz not null,      -- avrundad till minuten
  ended_at   timestamptz,
  still_min  smallint,
  outcome    text check (outcome in ('in', 'left', 'unknown')),
  confirmed  boolean not null default false,
  guest      boolean not null default false,
  attested   boolean not null default false,
  net        text
);
create index if not exists queue_dwells_venue_at on public.queue_dwells (venue_id, started_at);
alter table public.queue_dwells enable row level security;
revoke all on public.queue_dwells from anon, authenticated;

-- Hemligheten delas med Edge Function app-attest (läser den med service role). Token = '<exp>.<sha256(secret.exp)>'.
insert into public.app_secrets (key, value) values ('attest_secret', gen_random_uuid()::text) on conflict (key) do nothing;

create table if not exists public.attest_keys (
  key_id     text primary key,
  public_key text not null,
  counter    bigint not null default 0,
  created_at timestamptz default now(),
  last_used  timestamptz not null default now()
);
alter table public.attest_keys enable row level security;
revoke all on public.attest_keys from anon, authenticated;

create or replace function public.qbar_attest_ok(p_token text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  s text := (select value from app_secrets where key = 'attest_secret');
  e text := split_part(p_token, '.', 1);
begin
  if s is null or p_token is null or p_token !~ '^[0-9]{1,12}\.[0-9a-f]{64}$' or to_timestamp(e::bigint) <= now() then
    return false;
  end if;
  return split_part(p_token, '.', 2) = encode(sha256(convert_to(s || '.' || e, 'UTF8')), 'hex');
end $$;

create or replace function public.dwell_start(p_id uuid, p_venues text[], p_waited_min int, p_token text default null)
returns void language plpgsql security definer set search_path = public as $$
declare h text;
begin
  if p_id is null or p_waited_min is null or p_waited_min not between 5 and 30
     or coalesce(cardinality(p_venues), 0) not between 1 and 3
     or (select count(distinct v) from unnest(p_venues) v) <> cardinality(p_venues) then
    raise exception 'ogiltigt anrop';
  end if;
  if 'qbar-demo' = any(p_venues) or (select count(*) from venues where id = any(p_venues)) <> cardinality(p_venues) then
    raise exception 'unknown_venue';
  end if;
  -- Omsändning från telefonens kö (qd_outbox): inget händer och spärren räknas inte.
  if exists (select 1 from queue_dwells where id = p_id) then return; end if;
  h := qbar_ip_limit('dwell', 60);
  insert into queue_dwells (id, venue_id, candidates, started_at, attested, net)
  values (p_id, case when cardinality(p_venues) = 1 then p_venues[1] end, p_venues,
          date_trunc('minute', now() - make_interval(mins => p_waited_min)), qbar_attest_ok(p_token),
          left(md5(h || ((now() at time zone 'Europe/Stockholm') - interval '6 hours')::date), 10))
  on conflict (id) do nothing;
end $$;

-- Saknas raden (avbruten eller aldrig startad) händer inget, så omsändningar inte fastnar.
create or replace function public.dwell_answer(p_id uuid, p_venue text, p_guest boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare c text[]; s timestamptz;
begin
  select candidates, started_at into c, s from queue_dwells where id = p_id;
  if not found then return; end if;
  if p_venue is null or not (p_venue = any(c)) or s < now() - interval '4 hours' then
    raise exception 'ogiltigt anrop';
  end if;
  update queue_dwells set venue_id = p_venue, confirmed = true, guest = coalesce(p_guest, false) where id = p_id;
end $$;

create or replace function public.dwell_cancel(p_id uuid) returns void
language sql security definer set search_path = public as $$
  delete from queue_dwells where id = p_id;
$$;

create or replace function public.dwell_end(p_id uuid, p_still_min int, p_outcome text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_still_min is null or p_still_min not between 5 and 120 or p_outcome is null
     or p_outcome not in ('in', 'left', 'unknown') then
    raise exception 'ogiltigt anrop';
  end if;
  update queue_dwells set ended_at = now(), still_min = p_still_min, outcome = p_outcome
   where id = p_id and ended_at is null;
end $$;

-- Varje del visas först från 3 olika nät (en person kan inte ensam skapa en kö). wait_n = antal mätningar.
create or replace function public.queue_live()
returns table (venue_id text, now_n int, wait_min int, wait_n int)
language sql stable security definer set search_path = public as $$
  with d as (
    select * from queue_dwells q
     where q.venue_id is not null and not q.guest and q.net is not null
       and (q.confirmed or q.attested
            or coalesce((select value from app_secrets where key = 'attest_required'), '') <> 'true')
  ), live as (
    select d.venue_id, count(distinct d.net)::int n from d
     where d.ended_at is null and d.started_at > now() - interval '60 minutes' group by d.venue_id
  ), done as (
    select d.venue_id, count(distinct d.net)::int nets, count(*)::int n,
           -- Viktad median: bekräftade rader räknas två gånger.
           (select round(percentile_cont(0.5) within group (order by x.still_min))::int
              from d x, generate_series(1, case when x.confirmed then 2 else 1 end)
             where x.venue_id = d.venue_id and x.outcome = 'in' and x.still_min between 5 and 60
               and x.ended_at > now() - interval '45 minutes') m
      from d
     where d.outcome = 'in' and d.still_min between 5 and 60 and d.ended_at > now() - interval '45 minutes'
     group by d.venue_id
  )
  select coalesce(l.venue_id, w.venue_id),
         case when l.n >= 3 then l.n else 0 end,
         case when w.nets >= 3 then w.m end,
         case when w.nets >= 3 then w.n else 0 end
    from live l full join done w on w.venue_id = l.venue_id
   where l.n >= 3 or w.nets >= 3;
$$;

-- "Är kön kvar?": ställen vars senaste rapport är 15–45 min gammal.
create or replace function public.venues_to_check() returns table (venue_id text)
language sql stable security definer set search_path = public as $$
  select r.venue_id from reports r where r.venue_id <> 'qbar-demo'
   group by r.venue_id
  having max(r.created_at) between now() - interval '45 minutes' and now() - interval '15 minutes';
$$;

-- Nätkoden behövs bara samma kväll; utan slut efter 6 h räknas mätningen aldrig som kötid.
select cron.schedule('qbar-komatning', '*/15 * * * *', $$
  update public.queue_dwells set net = null where net is not null and started_at < now() - interval '24 hours';
  update public.queue_dwells set outcome = 'unknown', ended_at = started_at + interval '60 minutes'
   where ended_at is null and started_at < now() - interval '6 hours';
  delete from public.attest_keys where last_used < now() - interval '90 days';
$$);

-- ── Visningar ───────────────────────────────────────────────────────────────
create table if not exists public.venue_views (venue_id text not null, at timestamptz not null default now());
create index if not exists venue_views_venue_at on public.venue_views (venue_id, at);
alter table public.venue_views enable row level security;
revoke all on public.venue_views from anon, authenticated;

create or replace function public.venue_view(p_venue text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from venues where id = p_venue) then raise exception 'unknown_venue'; end if;
  perform qbar_ip_limit('view', 300);
  insert into venue_views (venue_id) values (p_venue);
end $$;

-- Hur många som öppnat ställen under 45 min efter dina rapporter där, senaste 7 dagarna.
create or replace function public.my_impact(p_user_id text) returns int
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(length(p_user_id), 0) < 20 then raise exception 'ogiltigt id'; end if;
  return (select count(*) from venue_views v
           where v.at > now() - interval '7 days'
             and exists (select 1 from reports r
                          where r.user_id = p_user_id and r.venue_id = v.venue_id
                            and v.at between r.created_at and r.created_at + interval '45 minutes'));
end $$;

select cron.schedule('qbar-visningar', '45 3 * * *', $$ delete from public.venue_views where at < now() - interval '30 days' $$);

-- ── Belöningar ──────────────────────────────────────────────────────────────
create table if not exists public.venue_rewards (
  venue_id   text primary key,
  needed     smallint not null check (needed between 1 and 20),
  reward     text not null check (char_length(reward) between 1 and 80),
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.venue_rewards enable row level security;
revoke all on public.venue_rewards from anon, authenticated;
-- Krogen läser sin egen rad (formuläret i krog.html).
grant select on public.venue_rewards to authenticated;
create policy "Krogen läser sin belöning" on public.venue_rewards for select to authenticated using (venue_id = krog_venue());

create or replace function public.krog_set_reward(p_needed int, p_reward text, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v text := krog_venue(); r text := btrim(p_reward);
begin
  if v is null then raise exception 'inget avtal'; end if;
  if p_needed is null or p_needed not between 1 and 20 or coalesce(char_length(r), 0) not between 1 and 80 then
    raise exception 'ogiltigt anrop';
  end if;
  insert into venue_rewards (venue_id, needed, reward, active) values (v, p_needed, r, coalesce(p_active, true))
  on conflict (venue_id) do update
    set needed = excluded.needed, reward = excluded.reward, active = excluded.active, updated_at = now();
end $$;

create or replace function public.venue_rewards_public() returns table (venue_id text, needed int, reward text)
language sql stable security definer set search_path = public as $$
  select venue_id, needed::int, reward from venue_rewards where active;
$$;

-- Kvällar (06–06, Stockholm) med rapport vid stället, senaste 90 dagarna, för ställen med aktiv belöning.
create or replace function public.my_rewards(p_user_id text)
returns table (venue_id text, nights int, needed int, reward text, earned boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(length(p_user_id), 0) < 20 then raise exception 'ogiltigt id'; end if;
  return query
    select w.venue_id, n.c, w.needed::int, w.reward, n.c >= w.needed
      from venue_rewards w
      join lateral (select count(distinct ((r.created_at at time zone 'Europe/Stockholm') - interval '6 hours')::date)::int c
                      from reports r
                     where r.user_id = p_user_id and r.venue_id = w.venue_id and r.near_venue
                       and r.created_at > now() - interval '90 days') n on n.c > 0
     where w.active;
end $$;

-- ── Sändare ─────────────────────────────────────────────────────────────────
create table if not exists public.venue_beacons (
  venue_id text primary key,
  uuid     uuid not null,
  major    int not null check (major between 0 and 65535),
  minor    int not null check (minor between 0 and 65535)
);
alter table public.venue_beacons enable row level security;
revoke all on public.venue_beacons from anon, authenticated;
grant select on public.venue_beacons to authenticated;
create policy "Krogen läser sin sändare" on public.venue_beacons for select to authenticated using (venue_id = krog_venue());

create or replace function public.krog_set_beacon(p_uuid uuid, p_major int, p_minor int) returns void
language plpgsql security definer set search_path = public as $$
declare v text := krog_venue();
begin
  if v is null then raise exception 'inget avtal'; end if;
  if p_uuid is null then delete from venue_beacons where venue_id = v; return; end if;
  if p_major is null or p_minor is null or p_major not between 0 and 65535 or p_minor not between 0 and 65535 then
    raise exception 'ogiltigt anrop';
  end if;
  insert into venue_beacons (venue_id, uuid, major, minor) values (v, p_uuid, p_major, p_minor)
  on conflict (venue_id) do update set uuid = excluded.uuid, major = excluded.major, minor = excluded.minor;
end $$;

create or replace function public.venue_beacons_public() returns table (venue_id text, uuid uuid, major int, minor int)
language sql stable security definer set search_path = public as $$
  select venue_id, uuid, major, minor from venue_beacons;
$$;

-- ── Behörigheter ────────────────────────────────────────────────────────────
revoke all on function public.qbar_attest_ok(text), public.dwell_start(uuid, text[], int, text),
  public.dwell_answer(uuid, text, boolean), public.dwell_cancel(uuid), public.dwell_end(uuid, int, text),
  public.queue_live(), public.venues_to_check(), public.venue_view(text), public.my_impact(text),
  public.krog_set_reward(int, text, boolean), public.venue_rewards_public(), public.my_rewards(text),
  public.krog_set_beacon(uuid, int, int), public.venue_beacons_public() from public, anon, authenticated;
grant execute on function public.dwell_start(uuid, text[], int, text), public.dwell_answer(uuid, text, boolean),
  public.dwell_cancel(uuid), public.dwell_end(uuid, int, text), public.queue_live(), public.venues_to_check(),
  public.venue_view(text), public.my_impact(text), public.venue_rewards_public(), public.my_rewards(text),
  public.venue_beacons_public() to anon, authenticated;
grant execute on function public.krog_set_reward(int, text, boolean), public.krog_set_beacon(uuid, int, int) to authenticated;
-- Policyerna på venue_rewards/venue_beacons körs som den inloggade; krog_venue() ger bara den egna krogen.
grant execute on function public.krog_venue() to authenticated;

commit;
