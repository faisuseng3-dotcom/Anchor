-- Spärr för gamla iOS-byggen: appen (från bygge 13) frågar min_ios_build() vid start och när den väcks, och ett äldre
-- bygge visar en helskärm som skickar till TestFlight. Värdet ligger i app_secrets (inte läsbar för anon), bara den här
-- nyckeln lämnas ut. Utan rad: ingen spärr. Höj efter att ett nytt bygge är ute i TestFlight:
--   insert into app_secrets (key, value) values ('min_ios_build', '14')
--     on conflict (key) do update set value = excluded.value;
create or replace function public.min_ios_build() returns int
language sql stable security definer set search_path = public as $$
  select value::int from app_secrets where key = 'min_ios_build' and value ~ '^[0-9]+$'
$$;

revoke all on function public.min_ios_build() from public;
grant execute on function public.min_ios_build() to anon, authenticated;

-- Bygge 13 är det första med spärren; äldre byggen frågar aldrig, så 13 stänger inte ute någon.
insert into public.app_secrets (key, value) values ('min_ios_build', '13') on conflict (key) do nothing;
