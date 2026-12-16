// App Attest: appen visar att den är vår app på en riktig iPhone och får en token (24 h) som dwell_start tar emot,
// så att kömätningar från den märks attested. Kontrollerna finns i verify.js; här bara HTTP och attest_keys.
// Driftsätts med --no-verify-jwt (appen skickar anon-nyckeln, men ingen inloggning behövs).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { checkChallenge, makeChallenge, makeToken, verifyAssertion, verifyAttestation } from './verify.js';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const allowDev = Deno.env.get('ATTEST_ALLOW_DEV') === 'true';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Samma hemlighet som qbar_attest_ok läser i SQL, så att token aldrig kan glida isär från databasen.
let secret: Promise<string> | null = null;
function attestSecret() {
  secret ??= db.from('app_secrets').select('value').eq('key', 'attest_secret').single().then(({ data, error }) => {
    if (error || !data) { secret = null; throw new Error('attest_secret saknas'); }
    return data.value as string;
  });
  return secret;
}

// keyId är base64 av en SHA-256 (44 tecken); attesteringen är några kB, försäkringen under 1 kB.
const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const b = await req.json().catch(() => null);
  try {
    const s = await attestSecret();
    if (b?.op === 'challenge') return json({ challenge: await makeChallenge(s) });

    if (!str(b?.keyId, 44) || !str(b?.challenge, 200)) return json({ error: 'input' }, 400);
    await checkChallenge(s, b.challenge);

    if (b.op === 'attest' && str(b.attestation, 20000)) {
      const publicKey = await verifyAttestation({ keyId: b.keyId, attestation: b.attestation, challenge: b.challenge, allowDev });
      const { error } = await db.from('attest_keys')
        .upsert({ key_id: b.keyId, public_key: publicKey, counter: 0, last_used: new Date().toISOString() });
      if (error) return json({ error: error.message }, 500);
      return json(await makeToken(s));
    }

    if (b.op === 'assert' && str(b.assertion, 2000)) {
      const { data: k, error } = await db.from('attest_keys').select('public_key, counter').eq('key_id', b.keyId).maybeSingle();
      if (error) return json({ error: error.message }, 500);
      if (!k) return json({ error: 'unknown_key' }, 401);
      const counter = await verifyAssertion({ assertion: b.assertion, challenge: b.challenge, publicKey: k.public_key, counter: k.counter });
      // Villkoret på gamla räknaren: två samtidiga anrop med samma försäkring kan inte båda gå igenom.
      const { data: up, error: e2 } = await db.from('attest_keys').update({ counter, last_used: new Date().toISOString() })
        .eq('key_id', b.keyId).eq('counter', k.counter).select('key_id');
      if (e2) return json({ error: e2.message }, 500);
      if (!up?.length) return json({ error: 'counter' }, 401);
      return json(await makeToken(s));
    }
    return json({ error: 'input' }, 400);
  } catch (e) {
    // Kontrollerna i verify.js kastar med en kort orsak; det enda andra felet är att hemligheten saknas.
    const msg = (e as Error).message;
    return json({ error: msg }, msg === 'attest_secret saknas' ? 500 : 401);
  }
});
