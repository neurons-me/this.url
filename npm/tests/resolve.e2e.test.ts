// resolve.e2e.test.ts -- a URL saved in a real (disposable) .me and found again by resolving its me:// address the way
// any client does: cleaker('me://<namespace>:read/web.pages.<id>').resolve() -> HTTP GET to the monad -> the monad's
// own NRP read (namespace from x-forwarded-host, disclosure) -> the record -> readUrlRecord -> the exact href.
// Reading the kernel object directly would not prove the address resolves; this does not touch the kernel.
//
// Disposable: an in-process monad (createMonadApp) on a loopback ephemeral port, temp state/claims, a fake seed, netget
// registration disabled. Never the machine's real monad.
// Run: ../../GUI/Typescript/node_modules/.bin/tsx --test tests/resolve.e2e.test.ts
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { place } from '../src/place.ts';
import { declareUrl, indexKey, readUrlRecord, recordAddress, saveUrl, type RecordIO } from '../src/record.ts';
import { openPlace, privateIndexKey, saveSealedUrl } from '../src/sealed.ts';
import ME from 'this.me';

const here = path.dirname(fileURLToPath(import.meta.url));
const allThis = path.resolve(here, '../../../..');
const NAMESPACE = 'urltest.local';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'this-url-e2e-'));
process.env.HOME = path.join(tmp, 'home');
process.env.SEED = 'disposable-this-url-e2e-seed-not-real';
process.env.ME_NAMESPACE = NAMESPACE;
process.env.ME_STATE_DIR = path.join(tmp, 'state');
process.env.MONAD_CLAIM_DIR = path.join(tmp, 'claims');
process.env.MONAD_NETGET_DISABLED = '1';
for (const d of ['home', 'state', 'claims']) fs.mkdirSync(path.join(tmp, d), { recursive: true, mode: 0o700 });

const load = (rel: string) => import(pathToFileURL(path.join(allThis, rel)).href);
const { createMonadApp } = await load('modules/monad/Typescript/src/index.ts');
const { resetKernelStateForTests } = await load('modules/monad/Typescript/src/kernel/manager.ts');
const cleakerModule = await load('modules/cleaker/Typescript/src/index.ts');
const cleaker = cleakerModule.default ?? cleakerModule.cleaker;

let server: import('node:http').Server;
let origin = '';

before(async () => {
  resetKernelStateForTests();
  const app = await createMonadApp({
    cwd: tmp, seed: process.env.SEED, namespace: NAMESPACE,
    stateDir: process.env.ME_STATE_DIR, claimDir: process.env.MONAD_CLAIM_DIR, selfConfigPath: path.join(tmp, 'self.json'),
  });
  server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  resetKernelStateForTests();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// The saver's transport: writes go to the monad as ordinary namespace writes (POST /); reads go through me:// resolution.
const resolveAddress = async (address: string) => {
  const res = await cleaker(address).resolve({ origin });
  return res;
};
const valueOf = (res: { ok: boolean; data: any }) => (res.ok ? res.data?.target?.value ?? res.data?.value : undefined);
const io: RecordIO = {
  async read(p) { return valueOf(await resolveAddress(`me://${NAMESPACE}:read/${p}`)); },
  async write(p, value) {
    const res = await fetch(`${origin}/`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-host': NAMESPACE }, body: JSON.stringify({ path: p, value }) });
    if (!res.ok) throw new Error(`write ${p}: HTTP ${res.status} ${await res.text()}`);
  },
};

const WIKI = 'https://es.wikipedia.org/wiki/Pastor_alem%C3%A1n?oldid=123#Historia';

test('save a URL, then resolve its me:// address and get the exact href back', async () => {
  const saved = await saveUrl(io, WIKI);
  const address = recordAddress(NAMESPACE, saved.id);
  assert.equal(address, `me://${NAMESPACE}:read/web.pages.${saved.id}`);
  const res = await resolveAddress(address);
  assert.equal(res.ok, true, JSON.stringify(res.data).slice(0, 300));
  const back = readUrlRecord(valueOf(res));
  assert.equal(back.href, WIKI, 'the exact URL, through me:// resolution');
  assert.deepEqual(valueOf(res), declareUrl(place(WIKI)), 'the stored record, field for field');
});

test('the same href again reuses the record; another revision is another record', async () => {
  const a = await saveUrl(io, WIKI);
  const b = await saveUrl(io, 'https://es.wikipedia.org/wiki/Pastor_alemán?oldid=123#Historia');
  assert.deepEqual([b.id, b.reused], [a.id, true]);
  const c = await saveUrl(io, WIKI.replace('123', '124'));
  assert.notEqual(c.id, a.id);
  assert.equal(readUrlRecord(valueOf(await resolveAddress(recordAddress(NAMESPACE, c.id)))).href, WIKI.replace('123', '124'));
});

test('hard URLs survive the round trip through the real store and resolution', async () => {
  for (const u of [
    'https://x.org/a%2Fb/c?b=2&a=1&b=3&&d=#frag&x=1',
    'https://x.org/a b/ñ?q=ü ö#sección 2',
    'https://x.org/#:~:text=three%20lines,end',
    'https://x.org/q?',
    'https://x.org/q#',
    'http://[::1]:8080/p',
    'file:///Users/me/notes/page.html#p3',
  ]) {
    const saved = await saveUrl(io, u);
    const back = readUrlRecord(valueOf(await resolveAddress(recordAddress(NAMESPACE, saved.id))));
    assert.equal(back.href, place(u).href, u);
  }
});

test('an id that was never saved resolves to nothing (no record, no href)', async () => {
  const res = await resolveAddress(`me://${NAMESPACE}:read/web.pages.page_${'0'.repeat(32)}`);
  assert.equal(valueOf(res) ?? null, null);
});

// ── sealed: only the audience opens it, through the same me:// resolution ─────────────────────────────────────────
const party = async (name: string) => {
  const pair = await ME.generateP256KeyPair();
  const identityHash = `test-${name}-${'0'.repeat(10)}`;
  return { id: { identityHash, publicKey: await ME.exportP256PublicKey(pair.publicKey) }, key: { identityHash, privateKey: pair.privateKey } };
};

test('sealed: a member opens the exact href; an outsider gets the envelope and cannot open it', async () => {
  const [owner, ana, eve] = await Promise.all([party('owner'), party('ana'), party('eve')]);
  const indexSecret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const saved = await saveSealedUrl(io, WIKI, { audience: [owner.id, ana.id], keys: [owner.key], indexSecret });
  const res = await resolveAddress(recordAddress(NAMESPACE, saved.id));
  assert.equal(res.ok, true);
  const stored = valueOf(res);
  // what anyone who resolves the address gets: an envelope that says nothing about the URL
  const wire = JSON.stringify(res.data);
  for (const leak of ['wikipedia', 'Pastor', 'oldid', 'Historia', 'https://']) assert.ok(!wire.includes(leak), `the resolved envelope leaks "${leak}"`);
  assert.equal(stored.type, 'this.url/sealed');
  // a member opens it
  assert.equal((await openPlace(stored, [ana.key])).href, WIKI, 'ana (in the audience) gets the exact href');
  assert.equal((await openPlace(stored, [owner.key])).href, WIKI);
  // an outsider cannot
  await assert.rejects(() => openPlace(stored, [eve.key]), 'eve (outside) cannot open it');
  await assert.rejects(() => openPlace(stored, []));
});

test('sealed index: the key is an HMAC of the href -- a guessed URL cannot be looked up; reuse still works for the saver', async () => {
  const [owner] = await Promise.all([party('owner2')]);
  const indexSecret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const u = 'https://example.org/private/notes?x=1';
  const first = await saveSealedUrl(io, u, { audience: [owner.id], keys: [owner.key], indexSecret });
  // an outsider who guesses the URL and computes the plain hash finds nothing
  const guessed = await resolveAddress(`me://${NAMESPACE}:read/web.index.${await indexKey(place(u).href)}`);
  assert.equal(valueOf(guessed) ?? null, null, 'a plain sha256 of a guessed href finds no index entry');
  // the saver, with the secret, finds it: same record reused
  const again = await saveSealedUrl(io, u, { audience: [owner.id], keys: [owner.key], indexSecret });
  assert.deepEqual([again.id, again.reused], [first.id, true]);
  const keyed = await resolveAddress(`me://${NAMESPACE}:read/web.index.${await privateIndexKey(place(u).href, indexSecret)}`);
  assert.equal(valueOf(keyed), first.id);
  // another secret is another index: nothing found, a new record
  const other = await saveSealedUrl(io, u, { audience: [owner.id], keys: [owner.key], indexSecret: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  assert.notEqual(other.id, first.id);
});

