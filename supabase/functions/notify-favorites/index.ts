// Skickar en notis till alla som har stället som favorit, för varje ny rapport (utom uppföljningar och den egna), och
// till dem som bara vill veta när kön blir kort (short_venue_ids, shortAlertFor i notify.js). Texten och statusen
// följer appens bedömning (qbar_notify_estimate), inte den enskilda rapporten.
// Anropas av databas-webhooken på INSERT i reports, se supabase/README.md.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { notificationFor, shortAlertFor } from './notify.js';
import { VENUE_PACE } from './venue-names.js';

webpush.setVapidDetails('mailto:qbar.info1@gmail.com', Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  // Anon-nyckeln är publik; utan hemligheten kunde vem som helst skicka notiser med påhittat innehåll.
  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) return new Response('nej', { status: 401 });
  const r = (await req.json()).record;

  let startedAt = null;
  if (r?.report_type === 'entered' && r.queue_session) {
    const { data } = await db.from('reports').select('created_at')
      .eq('queue_session', r.queue_session).order('created_at').limit(1);
    startedAt = data?.[0]?.created_at ?? null;
  }
  let est = null;
  if (r?.report_type === 'initial') {
    const { data, error } = await db.rpc('qbar_notify_estimate',
      { p_venue: r.venue_id, p_pace: VENUE_PACE[r.venue_id] ?? 'normal', p_at: r.created_at }).single();
    if (error) return new Response(error.message, { status: 500 });
    est = data;
  }
  const n = notificationFor(r, startedAt, est);
  if (!n) return new Response('ingen notis');
  const short = shortAlertFor(r, est);

  // id:t finns i VENUE_NAMES (annars ingen notis ovan), alltså bara [a-z0-9-], och går att lägga i filtret som det är.
  const { data: all, error } = await db.from('push_subscriptions').select('endpoint, p256dh, auth, venue_ids')
    .or(`venue_ids.cs.{${r.venue_id}},short_venue_ids.cs.{${r.venue_id}}`).neq('user_id', r.user_id);
  if (error) return new Response(error.message, { status: 500 });
  // Favorit vinner: den som har stället i båda listorna får vanliga notisen.
  const subs = all.map((s) => ({ ...s, n: s.venue_ids.includes(r.venue_id) ? n : short })).filter((s) => s.n);

  const gone: string[] = [];
  await Promise.all(subs.map((s) =>
    // TTL 15 min: en körapport som kommer fram senare än så säger inget om kön längre.
    webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(s.n), { TTL: 900, urgency: 'high' })
      .catch((e) => {
        if (e.statusCode === 404 || e.statusCode === 410) gone.push(s.endpoint); // avinstallerad eller avstängd
        else console.error('push misslyckades', e.statusCode, e.body);
      })
  ));
  if (gone.length) await db.from('push_subscriptions').delete().in('endpoint', gone);
  return new Response('skickat ' + (subs.length - gone.length));
});
