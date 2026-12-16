// Apples App Attest på servern: utmaning, attestering (nyckeln är skapad i Secure Enclave i vår app på en riktig
// iPhone), försäkring (senare anrop signerade med samma nyckel) och token som SQL:s qbar_attest_ok kontrollerar.
// Ren JS utan Deno, så att Vitest kör samma kod (tests/attest.test.js). Steg: developer.apple.com/documentation/
// devicecheck/validating-apps-that-connect-to-your-server
import './reflect.js';
import { decode } from 'cbor-x';
import { X509Certificate } from '@peculiar/x509';

export const APP_ID = 'MMV92X5HDJ.se.qbar.app';
export const CHALLENGE_SEC = 300;
export const TOKEN_SEC = 24 * 3600;
const NONCE_OID = '1.2.840.113635.100.8.2';

// Apple App Attestation Root CA, www.apple.com/certificateauthority (SHA-256 1C:B9:82:3B:…:62:42:C9:32), giltig till 2045.
export const APPLE_ROOT_PEM = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

const enc = new TextEncoder();
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const concat = (a, b) => { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
const nowSec = (now) => Math.floor(now / 1000);
const fail = (why) => { throw new Error(why); };

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

// Tillståndslös utmaning: servern behöver inte spara den, MAC:en visar att vi gav ut den och exp att den är färsk.
export async function makeChallenge(secret, now = Date.now()) {
  const body = (nowSec(now) + CHALLENGE_SEC) + '.' + hex(crypto.getRandomValues(new Uint8Array(16)));
  return body + '.' + await hmacHex(secret, body);
}

export async function checkChallenge(secret, challenge, now = Date.now()) {
  const p = typeof challenge === 'string' ? challenge.split('.') : [];
  if (p.length !== 3 || !/^\d+$/.test(p[0])) fail('challenge');
  if (await hmacHex(secret, p[0] + '.' + p[1]) !== p[2]) fail('challenge');
  const exp = Number(p[0]);
  if (exp <= nowSec(now) || exp > nowSec(now) + CHALLENGE_SEC) fail('challenge_expired');
}

// Samma formel som qbar_attest_ok i SQL: hex(sha256(secret || '.' || exp)), exp i unixsekunder.
export async function makeToken(secret, now = Date.now()) {
  const exp = nowSec(now) + TOKEN_SEC;
  return { token: exp + '.' + hex(await sha256(enc.encode(secret + '.' + exp))), exp };
}

// authenticatorData: rpIdHash 32 | flaggor 1 | räknare 4 | (attestering: aaguid 16 | id-längd 2 | id).
async function checkAuthData(authData) {
  if (authData.length < 37) fail('authdata');
  if (!same(authData.subarray(0, 32), await sha256(enc.encode(APP_ID)))) fail('rpid');
  return new DataView(authData.buffer, authData.byteOffset, authData.length).getUint32(33);
}

const nonceOf = async (authData, challenge) => sha256(concat(authData, await sha256(enc.encode(challenge))));
const bytes = (v) => (v instanceof Uint8Array ? v : fail('cbor'));

// Returnerar den publika nyckeln (SPKI, base64) att spara i attest_keys.
export async function verifyAttestation({ keyId, attestation, challenge, root = APPLE_ROOT_PEM, allowDev = false, now = Date.now() }) {
  const id = fromB64(keyId);
  const att = decode(fromB64(attestation));
  if (att?.fmt !== 'apple-appattest' || !Array.isArray(att.attStmt?.x5c) || att.attStmt.x5c.length < 2) fail('format');
  const authData = bytes(att.authData);
  const [leaf, ca] = att.attStmt.x5c.slice(0, 2).map((c) => new X509Certificate(bytes(c)));
  const rootCert = new X509Certificate(root);
  const date = new Date(now);
  if (!await ca.verify({ publicKey: rootCert.publicKey, date }) || !await leaf.verify({ publicKey: ca.publicKey, date })) fail('chain');

  // Tillägget är SEQUENCE { [1] { OCTET STRING nonce } }: 30 24 a1 22 04 20 + 32 byte.
  const ext = new Uint8Array(leaf.getExtension(NONCE_OID)?.value ?? []);
  const nonce = await nonceOf(authData, challenge);
  if (!same(ext.subarray(0, 6), [0x30, 0x24, 0xa1, 0x22, 0x04, 0x20]) || !same(ext.subarray(6), nonce)) fail('nonce');

  // P-256 i SPKI är 91 byte, och de sista 65 är punkten (04 | x | y) vars SHA-256 är nyckelns id.
  const spki = new Uint8Array(leaf.publicKey.rawData);
  if (spki.length !== 91 || !same(await sha256(spki.subarray(26)), id)) fail('key_id');

  if (await checkAuthData(authData) !== 0) fail('counter');
  if (authData.length < 55) fail('authdata');
  const aaguid = new TextDecoder().decode(authData.subarray(37, 53));
  if (aaguid !== 'appattest\0\0\0\0\0\0\0' && !(allowDev && aaguid === 'appattestdevelop')) fail('aaguid');
  const len = (authData[53] << 8) | authData[54];
  if (authData.length < 55 + len || !same(authData.subarray(55, 55 + len), id)) fail('credential_id');
  return toB64(spki);
}

// ECDSA-signaturen kommer i DER; WebCrypto vill ha r och s som 32 byte vardera.
function derToRaw(der) {
  const out = new Uint8Array(64);
  let i = 2 + (der[1] & 0x80 ? der[1] & 0x7f : 0);
  for (const at of [0, 32]) {
    if (der[i] !== 0x02) fail('signature');
    let len = der[i + 1], v = der.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) fail('signature');
    out.set(v, at + 32 - v.length);
  }
  return out;
}

// Returnerar den nya räknaren; den måste vara större än den sparade så att en avlyssnad försäkring inte går att spela upp.
export async function verifyAssertion({ assertion, challenge, publicKey, counter }) {
  const a = decode(fromB64(assertion));
  const authData = bytes(a?.authenticatorData);
  const signature = bytes(a.signature);
  const key = await crypto.subtle.importKey('spki', fromB64(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(signature), await nonceOf(authData, challenge))) fail('signature');
  const n = await checkAuthData(authData);
  if (n <= Number(counter)) fail('counter');
  return n;
}
