import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {signInEmail} from '../backstage/sign-in-email.js';
import {pages} from '../backstage/server.js';
import {owners} from '../backstage/owners.js';
import {database} from '../tools/local-db.mjs';

const sha = input => createHash('sha256').update(input).digest('hex');

test('Backstage uses the approved inline stage art and a readable code without remote content', () => {
  const {html, text, subject, attachments} = signInEmail('12345678');
  assert.equal(subject, 'Your Backstage sign-in code');
  for (const body of [html, text]) {
    assert.equal(body.split('12345678').length, 2);
    assert.match(body, /ten minutes/i);
    assert.match(body, /never share/i);
    assert.match(body, /ignore this email/i);
  }
  assert.doesNotMatch(html, /<a\b|href=|url\(|<script|https?:/i);
  assert.match(html, /alt="SHOWDOWN Championship"/);
  assert.equal(attachments.length, 1);
  const [image] = attachments;
  assert.equal(image.content_type, 'image/jpeg');
  assert.deepEqual([...html.matchAll(/src="([^"]+)"/g)].map(m => m[1]), ['cid:'+image.content_id]);
  assert.equal(sha(Buffer.from(image.content, 'base64')),
    'f2c68ea0e179b40d44ab76ce89baa3d9c3ae2e09c0905cdaa10fb0f1bd3c05e0');
  for (const bad of [null, '1234', 12345678, '12345678<img>', '123456789']) {
    assert.throws(() => signInEmail(bad), TypeError);
  }
});

test('the Pages mail request keeps the owner, idempotency and browser challenge intact', async t => {
  const db = database(), email = 'synthetic-owner@example.invalid', owner = sha(email);
  owners.set(owner, 'Dene');
  t.after(() => { owners.delete(owner); db.sqlite.close(); });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({url, options});
    return Response.json({id:'test-only'});
  });
  const site = 'https://showdownaus.com';
  const call = (payload, cookie = '') => pages({
    request: new Request(site+'/api/backstage', {
      method:'POST', headers:{Origin:site, Cookie:cookie, 'Content-Type':'application/json'},
      body: JSON.stringify(payload)
    }),
    env:{BACKSTAGE:db, RESEND_API_KEY:'re_offline'}
  });
  assert.equal((await call({action:'login', email:'unknown@example.invalid'})).status, 200);
  assert.equal(sent.length, 0);
  const challenge = await call({action:'login', email});
  assert.deepEqual(await challenge.json(), {ok:true});
  assert.equal(sent.length, 1);
  const {url, options} = sent[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.match(options.headers['Idempotency-Key'], /^backstage\/[0-9a-f]{64}$/);
  const body = JSON.parse(options.body);
  const code = body.text.match(/\b\d{8}\b/)[0];
  assert.equal(body.from, 'SHOWDOWN <admin@showdownaus.com>');
  assert.deepEqual(body.to, [email]);
  assert.ok(body.html.includes('>'+code+'<'));
  assert.equal(body.attachments.length, 1);
  const cookie = challenge.headers.get('set-cookie').split(';')[0];
  assert.equal((await call({action:'verify', code}, cookie)).status, 200);
  assert.equal(sent.length, 1);
});
