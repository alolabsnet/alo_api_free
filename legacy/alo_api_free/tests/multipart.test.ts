import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { buildMultipart, parseMultipart, readRawBodyCapped } from '../src/server/multipart.ts';

test('multipart round-trips binary payloads containing CRLF and boundary-like bytes', () => {
  const audio = Buffer.from([0x00, 0x0d, 0x0a, 0x2d, 0x2d, 0xff, 0x0d, 0x0a]);
  const built = buildMultipart([
    { name: 'model', data: Buffer.from('whisper-1') },
    { name: 'file', filename: 'a.wav', contentType: 'audio/wav', data: audio },
  ], 'bnd123');
  const parts = parseMultipart(built.body, built.contentType);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].name, 'model');
  assert.equal(parts[0].data.toString('utf8'), 'whisper-1');
  assert.equal(parts[1].filename, 'a.wav');
  assert.equal(parts[1].contentType, 'audio/wav');
  assert.ok(parts[1].data.equals(audio));
});

test('multipart parser returns no parts for missing or invalid boundaries', () => {
  assert.deepEqual(parseMultipart(Buffer.from('x'), undefined), []);
  assert.deepEqual(parseMultipart(Buffer.from('x'), 'application/json'), []);
  assert.deepEqual(parseMultipart(Buffer.from('no boundary here'), 'multipart/form-data; boundary=zz'), []);
});

test('readRawBodyCapped enforces the byte cap', async () => {
  const ok = await readRawBodyCapped(Readable.from([Buffer.from('abc'), Buffer.from('def')]), 10);
  assert.equal(ok.toString(), 'abcdef');
  await assert.rejects(
    readRawBodyCapped(Readable.from([Buffer.alloc(8), Buffer.alloc(8)]), 10),
    /maximum allowed size/,
  );
});
