-- Notiserna (supabase/functions/notify-favorites) följer samma bedömning som appen visar, inte den enskilda rapportens
-- queue_status: en obekräftad rapport skickade annars "Kort kö nu" medan appen sa "10–24 i kö" eller "Oklart läge".
-- qbar_notify_estimate ger qbar_estimate vid p_at (rapportens tid) med startgissningen som venue_stats tar fram
-- (qbar_prior över 8 veckors takter, annars PACE_RATE ur p_pace), och statusen strax före (utan den nya rapporten).
-- prev_status är null utan kömätning de senaste 45 min och 'few' när den inte var bekräftad.
-- Bara service role (Edge Function) anropar den; Supabases standardrättigheter ger den execute.
begin;

create function public.qbar_notify_estimate(p_venue text, p_pace text, p_at timestamptz,
  out ahead float8, out confirmed boolean, out wait_text text, out status text, out prev_status text)
language plpgsql stable set search_path = public as $$
declare
  pace float8 := case p_pace when 'slow' then 1.0 when 'fast' then 3.0 else 2.0 end; -- PACE_RATE
  rates float8[]; starts timestamptz[]; prior float8; e record;
begin
  select array_agg(r.rate), array_agg(r.started_at) into rates, starts
    from qbar_rates(p_venue, p_at - interval '8 weeks', p_at) r;
  prior := qbar_prior(rates, starts, p_at, pace);
  select * into e from qbar_estimate(p_venue, p_at, prior);
  ahead := e.ahead; confirmed := e.confirmed; wait_text := e.wait_text; status := e.status;
  select x.status into prev_status from qbar_estimate(p_venue, p_at - interval '1 millisecond', prior) x;
end $$;

revoke all on function public.qbar_notify_estimate(text, text, timestamptz) from public, anon, authenticated;

commit;
