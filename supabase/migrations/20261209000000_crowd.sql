-- Publiken: könsfördelningen bland dem som rapporterat "Jag är inne" senaste timmen ("Publik: 55% män / 45% kvinnor").
-- Könet väljs frivilligt i Profil och finns annars bara i telefonen (qb_gender). Det sparas aldrig i reports, arkivet
-- eller krogsidan, bara här, utan id och i högst en timme (plus gallringens 15 min).
--  - En röst kräver ett riktigt "inne": samma telefons kö-session, kömätningen gjord vid stället (near_venue true) och
--    minst 2 min före "inne", som är högst 5 min gammalt. Ett skript med nytt id når alltså inte hit utan en kö-session,
--    och den begränsar reports_guard redan (5 min per id, 2 kömätningar per nät och ställe på 45 min).
--  - En telefon räknas en gång per ställe och timme: token = sha256(user_id:venue_id) går inte att koppla mellan ställen.
--  - Andra ser bara summor, och först från 10 rapporter. Icke-binära räknas med först från 5, annars inte alls: en
--    andel på 1–4 personer pekar ut den enskilda.
begin;

create table if not exists public.crowd_entries (
  venue_id   text not null,
  gender     text not null check (gender in ('m', 'k', 'x')),
  token      text not null,
  created_at timestamptz not null default now()
);
create index if not exists crowd_entries_venue_at on public.crowd_entries (venue_id, created_at);
create index if not exists crowd_entries_token on public.crowd_entries (token);
alter table public.crowd_entries enable row level security;
revoke all on public.crowd_entries from anon, authenticated;

create or replace function public.crowd_token(p_user_id text, p_venue_id text) returns text
language sql immutable as $$ select encode(sha256(convert_to(p_user_id || ':' || p_venue_id, 'UTF8')), 'hex') $$;
revoke all on function public.crowd_token(text, text) from public, anon, authenticated;

-- Tyst: samma svar oavsett om rösten räknades, så att ett skript inte kan pröva sig fram.
create or replace function public.crowd_add(p_user_id text, p_session text, p_gender text) returns void
language plpgsql security definer set search_path = public as $$
declare v text; t text;
begin
  if coalesce(length(p_user_id), 0) < 20 or p_gender is null or p_gender not in ('m', 'k', 'x') then
    raise exception 'ogiltigt anrop';
  end if;
  select e.venue_id into v
    from reports e
    join reports i on i.queue_session = e.queue_session and i.user_id = e.user_id and i.report_type = 'initial'
   where e.user_id = p_user_id and e.queue_session = p_session and e.report_type = 'entered'
     and e.created_at > now() - interval '5 minutes'
     and i.near_venue is true and e.created_at >= i.created_at + interval '2 minutes'
     and e.venue_id <> 'qbar-demo';
  if v is null then return; end if;
  t := crowd_token(p_user_id, v);
  if exists (select 1 from crowd_entries where token = t and created_at > now() - interval '1 hour') then return; end if;
  insert into crowd_entries (venue_id, gender, token) values (v, p_gender, t);
end $$;

create or replace function public.crowd_mix() returns table (venue_id text, men int, women int, nonbinary int)
language sql stable security definer set search_path = public as $$
  select venue_id, m, k, x
    from (select venue_id, count(*) filter (where gender = 'm')::int m, count(*) filter (where gender = 'k')::int k,
                 case when count(*) filter (where gender = 'x') >= 5 then count(*) filter (where gender = 'x') else 0 end::int x
            from crowd_entries where created_at > now() - interval '1 hour' group by venue_id) c
   where m + k + x >= 10;
$$;

revoke all on function public.crowd_add(text, text, text), public.crowd_mix() from public;
grant execute on function public.crowd_add(text, text, text), public.crowd_mix() to anon, authenticated;

-- Radera min data och Ångra tar också rösten. Samma funktioner som i 20261111040000_on_my_way.sql och
-- 20261111050000_delete_my_report.sql, plus crowd_entries.
create or replace function public.delete_my_data(p_user_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(length(p_user_id), 0) < 20 then raise exception 'ogiltigt id'; end if;
  delete from reports where user_id = p_user_id;
  delete from push_subscriptions where user_id = p_user_id;
  delete from on_my_way where user_id = p_user_id;
  delete from crowd_entries where token in (select crowd_token(p_user_id, id) from venues);
end $$;

create or replace function public.delete_my_report(p_user_id text, p_report_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare s text; v text; n int;
begin
  if coalesce(length(p_user_id), 0) < 20 then raise exception 'ogiltigt id'; end if;
  select queue_session, venue_id into s, v from reports
   where id = p_report_id and user_id = p_user_id and report_type = 'initial' and created_at > now() - interval '45 minutes';
  if not found then return 0; end if;
  delete from reports where user_id = p_user_id and (id = p_report_id or (s is not null and queue_session = s));
  get diagnostics n = row_count;
  delete from crowd_entries where token = crowd_token(p_user_id, v);
  return n;
end $$;

select cron.schedule('qbar-publik', '*/15 * * * *', $$ delete from public.crowd_entries where created_at < now() - interval '1 hour' $$);

commit;
