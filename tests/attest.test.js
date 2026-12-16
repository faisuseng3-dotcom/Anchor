// App Attest på servern (supabase/functions/app-attest/verify.js), mot en egen rot-CA och syntetiska Apple-strukturer.
import { describe, it, expect, beforeAll } from 'vitest';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { encode } from 'cbor-x';
import '../supabase/functions/app-attest/reflect.js';
import { X509CertificateGenerator, Extension } from '@peculiar/x509';
import {
  APP_ID, makeChallenge, checkChallenge, makeToken, verifyAttestation, verifyAssertion, toB64,
} from '../supabase/functions/app-attest/verify.js';

const SECRET = 'hemlig';
const EC = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
const sha = (b) => createHash('sha256').update(b).digest();
const day = 864e5;
let root, inter, leafKeys, leafPem, spki, keyId, otherRoot;

async function selfSigned(cn) {
  const keys = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  const cert = await X509CertificateGenerator.createSelfSigned({
    name: 'CN=' + cn, keys, signingAlgorithm: EC, notBefore: new Date(Date.now() - day), notAfter: new Date(Date.now() + day),
  });
  return { keys, cert };
}

// Bygger attesteringen som appen skickar: ändringarna i opts gör en del fel i taget.
async function attestation(challenge, opts = {}) {
  const head = Buffer.alloc(37);
  sha(opts.rpId ?? APP_ID).copy(head);
  head[32] = 0x40;
  head.writeUInt32BE(opts.counter ?? 0, 33);
  const authData = Buffer.concat([head, Buffer.from(opts.aaguid ?? 'appattest\0\0\0\0\0\0\0'), Buffer.from([0, 32]), sha(spki.subarray(26))]);
  const nonce = sha(Buffer.concat([authData, sha(opts.nonceChallenge ?? challenge)]));
  const leaf = await X509CertificateGenerator.create({
    subject: 'CN=leaf', issuer: inter.cert.subject, publicKey: leafKeys.publicKey, signingKey: inter.keys.privateKey,
    signingAlgorithm: EC, notBefore: new Date(Date.now() - day), notAfter: new Date(Date.now() + day),
    extensions: [new Extension('1.2.840.113635.100.8.2', false, Buffer.concat([Buffer.from([0x30, 0x24, 0xa1, 0x22, 0x04, 0x20]), nonce]))],
  });
  return toB64(encode({ fmt: 'apple-appattest', attStmt: { x5c: [Buffer.from(leaf.rawData), Buffer.from(inter.cert.rawData)], receipt: Buffer.alloc(4) }, authData }));
}

function assertion(challenge, counter, rpId = APP_ID) {
  const authData = Buffer.alloc(37);
  sha(rpId).copy(authData);
  authData.writeUInt32BE(counter, 33);
  // Appen signerar nonce med ECDSA-SHA256, DER-kodat (som DCAppAttestService).
  const signature = sign('sha256', sha(Buffer.concat([authData, sha(challenge)])), leafPem);
  return toB64(encode({ signature, authenticatorData: authData }));
}

beforeAll(async () => {
  root = await selfSigned('root');
  otherRoot = (await selfSigned('fel rot')).cert.toString('pem');
  const keys = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  inter = {
    keys,
    cert: await X509CertificateGenerator.create({
      subject: 'CN=mellan', issuer: root.cert.subject, publicKey: keys.publicKey, signingKey: root.keys.privateKey,
      signingAlgorithm: EC, notBefore: new Date(Date.now() - day), notAfter: new Date(Date.now() + day),
    }),
  };
  leafKeys = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  leafPem = createPrivateKey({ key: Buffer.from(await crypto.subtle.exportKey('pkcs8', leafKeys.privateKey)), format: 'der', type: 'pkcs8' });
  spki = Buffer.from(await crypto.subtle.exportKey('spki', leafKeys.publicKey));
  keyId = toB64(sha(spki.subarray(26)));
});

const attest = async (opts = {}, extra = {}) => {
  const challenge = await makeChallenge(SECRET);
  return verifyAttestation({ keyId, challenge, attestation: await attestation(challenge, opts), root: root.cert.toString('pem'), ...extra });
};

describe('utmaningen', () => {
  it('godtas inom 5 min, inte efter eller med ändrad MAC', async () => {
    const c = await makeChallenge(SECRET);
    await expect(checkChallenge(SECRET, c)).resolves.toBeUndefined();
    await expect(checkChallenge(SECRET, c, Date.now() + 301e3)).rejects.toThrow('challenge_expired');
    await expect(checkChallenge('annan', c)).rejects.toThrow('challenge');
    await expect(checkChallenge(SECRET, c.replace(/^\d+/, (e) => String(+e + 3600)))).rejects.toThrow('challenge');
    await expect(checkChallenge(SECRET, 42)).rejects.toThrow('challenge');
  });
});

describe('attesteringen', () => {
  it('godtar en riktig kedja och ger nyckeln som SPKI', async () => {
    expect(await attest()).toBe(spki.toString('base64'));
  });
  it('avvisar fel rot, fel app, fel nonce, räknare över 0 och utvecklingsmiljön', async () => {
    await expect(attest({}, { root: otherRoot })).rejects.toThrow('chain');
    await expect(attest({ rpId: 'MMV92X5HDJ.se.annan.app' })).rejects.toThrow('rpid');
    await expect(attest({ nonceChallenge: 'annan' })).rejects.toThrow('nonce');
    await expect(attest({ counter: 1 })).rejects.toThrow('counter');
    await expect(attest({ aaguid: 'appattestdevelop' })).rejects.toThrow('aaguid');
    expect(await attest({ aaguid: 'appattestdevelop' }, { allowDev: true })).toBe(spki.toString('base64'));
  });
  it('avvisar ett keyId som inte hör till certifikatets nyckel', async () => {
    await expect(attest({}, { keyId: toB64(sha('annan')) })).rejects.toThrow('key_id');
  });
});

describe('försäkringen', () => {
  const pk = () => spki.toString('base64');
  it('godtar en större räknare och ger den nya', async () => {
    const c = await makeChallenge(SECRET);
    expect(await verifyAssertion({ assertion: assertion(c, 5), challenge: c, publicKey: pk(), counter: 4 })).toBe(5);
  });
  it('avvisar uppspelad eller gammal räknare, annan utmaning och fel app', async () => {
    const c = await makeChallenge(SECRET);
    await expect(verifyAssertion({ assertion: assertion(c, 5), challenge: c, publicKey: pk(), counter: 5 })).rejects.toThrow('counter');
    await expect(verifyAssertion({ assertion: assertion(c, 3), challenge: c, publicKey: pk(), counter: 5 })).rejects.toThrow('counter');
    await expect(verifyAssertion({ assertion: assertion(c, 6), challenge: 'annan', publicKey: pk(), counter: 5 })).rejects.toThrow('signature');
    await expect(verifyAssertion({ assertion: assertion(c, 6, 'x.y'), challenge: c, publicKey: pk(), counter: 5 })).rejects.toThrow('rpid');
  });
});

describe('token', () => {
  it('är exp.hex(sha256(secret.exp)) med exp om 24 h, som qbar_attest_ok', async () => {
    const now = Date.UTC(2026, 11, 15, 22);
    const { token, exp } = await makeToken(SECRET, now);
    expect(exp).toBe(now / 1000 + 86400);
    expect(token).toBe(exp + '.' + createHash('sha256').update(SECRET + '.' + exp, 'utf8').digest('hex'));
  });
});
