import test from 'node:test';
import assert from 'node:assert/strict';
import { act, check } from './lib.js';

process.env.NODE_ENV = 'test';
const me = { email: 'marketing@example.edu', role: 'marketing' };
const brief = { eventType: 'Webinar', program: 'Online MBA', title: 'Meet the MBA', date: '2027-01-14T18:00', audience: 'Working professionals', goal: 100, budget: 4000 };
const ad = (headline, description = 'ok', channel = 'google') => ({ type: 'ad', channel, content: { headline, description } });
async function planned() {
  const db = { campaign: null, audit: [] };
  await act(db, me, 'brief', brief);
  await act(db, me, 'plan', { picks: [{ channel: 'google', budget: 1000 }] });
  return db;
}
const approveAll = async db => { for (const a of db.campaign.assets) await act(db, me, 'approve', a); };

test('Google headline limit is 30', () => {
  assert.equal(check(ad('x'.repeat(30))).length, 0);
  assert.equal(check(ad('x'.repeat(31))).length, 1);
});
test('Google description limit is 90', () => assert.equal(check(ad('a', 'x'.repeat(91))).length, 1));
test('promises are flagged', () => assert.equal(check(ad('Guaranteed admission')).length, 1));
test('form needs email consent', () => assert.equal(check({ type: 'form', content: { fields: 'name, email', consentLabel: '' } }).length, 1));
test('failing asset cannot be approved', async () => {
  const db = await planned();
  await act(db, me, 'edit', { id: 0, content: { headline: 'x'.repeat(31) } });
  await assert.rejects(act(db, me, 'approve', db.campaign.assets[0]), { status: 422 });
});
test('launch needs every approval and a confirmation', async () => {
  const db = await planned();
  await assert.rejects(act(db, me, 'launch', { confirm: true }), { status: 409 });
  await approveAll(db);
  await assert.rejects(act(db, me, 'launch', {}), { status: 400 });
  await act(db, me, 'launch', { confirm: true });
  assert.ok(db.campaign.launched);
  assert.match(db.audit.at(-1).action, /^launch/);
});
test('editing revokes approval', async () => {
  const db = await planned();
  await approveAll(db);
  await act(db, me, 'edit', { id: 0, content: {} });
  await assert.rejects(act(db, me, 'launch', { confirm: true }), { status: 409 });
});
test('advisor and anonymous are blocked', async () => {
  const db = await planned();
  for (const action of ['state', 'brief', 'plan', 'approve', 'edit', 'regenerate', 'launch']) {
    await assert.rejects(act(db, { role: 'advisor' }, action, {}), { status: 403 });
    await assert.rejects(act(db, undefined, action, {}), { status: 401 });
  }
});
test('API returns 403 to an advisor', async t => {
  const { server } = await import('./server.js');
  await new Promise(r => server.listen(0, r));
  t.after(() => server.close());
  const post = (path, body, cookie = '') => fetch(`http://localhost:${server.address().port}/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  const login = await post('login', { email: 'advisor@example.edu', password: process.env.DEMO_PASSWORD || 'demo' });
  assert.equal((await post('state', {}, login.headers.get('set-cookie').split(';')[0])).status, 403);
});
