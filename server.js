import http from 'node:http';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { act, templateProvider, llmProvider, check } from './lib.js';

const FILE = process.env.DATA_FILE || 'data.json';
const PASSWORD = process.env.DEMO_PASSWORD || 'demo';
const USERS = { 'marketing@example.edu': 'marketing', 'advisor@example.edu': 'advisor' };
const db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE)) : { campaign: null, audit: [] };
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); };
const provider = process.env.ANTHROPIC_API_KEY ? llmProvider(process.env.ANTHROPIC_API_KEY) : templateProvider;
const sessions = new Map();

export const server = http.createServer(async (req, res) => {
  const send = (status, data, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
  try {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(new URL('./index.html', import.meta.url)));
    }
    if (req.method !== 'POST' || !req.url.startsWith('/api/')) return send(404, { error: 'Not found' });
    // Requiring JSON blocks cross-site form posts.
    if (!req.headers['content-type']?.startsWith('application/json')) return send(415, { error: 'Send JSON' });
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 1e5) return send(413, { error: 'Too large' }); }
    const body = JSON.parse(raw || '{}') || {};
    const action = req.url.slice(5);
    if (action === 'login') {
      if (!Object.hasOwn(USERS, body.email) || body.password !== PASSWORD) return send(401, { error: 'Wrong email or password' });
      const token = randomUUID();
      sessions.set(token, { email: body.email, role: USERS[body.email] });
      return send(200, { ok: true }, { 'set-cookie': `sid=${token}; HttpOnly; SameSite=Strict; Path=/` });
    }
    const user = sessions.get(req.headers.cookie?.match(/sid=([\w-]+)/)?.[1]);
    await act(db, user, action, body, provider);
    if (action !== 'state') save();
    const c = db.campaign;
    send(200, { ...db, campaign: c && { ...c, assets: c.assets.map(a => ({ ...a, errors: check(a) })) } });
  } catch (e) {
    send(e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.status ? e.message : 'Request failed' });
  }
});
if (process.env.NODE_ENV !== 'test') server.listen(process.env.PORT || 3000, () => console.log('http://localhost:3000'));
