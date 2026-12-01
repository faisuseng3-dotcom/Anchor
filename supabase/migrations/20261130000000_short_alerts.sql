-- "Säg till när kön är kort": per prenumeration en lista med ställen där man bara vill ha en notis när kön BLIR kort
-- eller försvinner (notify-favorites, shortAlertFor i notify.js). Kör den här FÖRE notify-favorites driftsätts (den
-- läser short_venue_ids) och före klienten som skickar p_short_venue_ids.
-- Gamla klienter skickar fem argument; den nya parametern har default '{}', så deras anrop fungerar som förut. Den
-- gamla femargumentsversionen tas bort: med båda kvar matchar ett anrop med fem argument två funktioner och nekas.
-- shortcut: en gammal klient skickar ingen short-lista och nollar den när den sparar favoriterna; händer bara med en
-- gammal och en ny flik i samma webbläsare. Byt till default null + coalesce mot den sparade listan om det märks.
begin;

alter table public.push_subscriptions add column if not exists short_venue_ids text[] not null default '{}';
create index if not exists push_subscriptions_short_venue_ids_idx on public.push_subscriptions using gin (short_venue_ids);

drop function if exists public.save_push_subscription(text, text, text, text, text[]);

-- Samma som i 20261122000000_report_hardening.sql, plus p_short_venue_ids: samma tak (400 nekas, 50 sparas), och
-- bara ställen som finns i venues sparas, så att listan inte kan fyllas med påhittade id.
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_user_id text, p_venue_ids text[], p_short_venue_ids text[] default '{}'
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_endpoint !~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'
     or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100
     or coalesce(length(p_user_id), 0) not between 1 and 100 or coalesce(cardinality(p_venue_ids), 0) > 400
     or coalesce(cardinality(p_short_venue_ids), 0) > 400 then
    raise exception 'ogiltig prenumeration';
  end if;
  perform qbar_ip_limit('push', 50);
  insert into push_subscriptions (endpoint, p256dh, auth, user_id, venue_ids, short_venue_ids, updated_at)
  values (p_endpoint, p_p256dh, p_auth, p_user_id, coalesce(p_venue_ids[1:50], '{}'),
          coalesce((array(select s from unnest(p_short_venue_ids) s where s in (select id from venues)))[1:50], '{}'), now())
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id,
        venue_ids = excluded.venue_ids, short_venue_ids = excluded.short_venue_ids, updated_at = now();
end $$;

revoke all on function public.save_push_subscription(text, text, text, text, text[], text[]) from public;
grant execute on function public.save_push_subscription(text, text, text, text, text[], text[]) to anon, authenticated;

-- PostgREST cachar funktionernas signaturer; utan omladdning hittar den inte den nya parametern förrän nästa omstart.
notify pgrst, 'reload schema';

commit;
