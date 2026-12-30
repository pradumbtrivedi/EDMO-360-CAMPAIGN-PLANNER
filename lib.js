export const CHANNELS = { // cpr = cost per registration (USD), share = default budget split
  meta: { cpr: 40, share: .3, head: 40, desc: 125, why: 'Broad reach with interest targeting' },
  linkedin: { cpr: 90, share: .25, head: 70, desc: 150, why: 'Targets job title and seniority' },
  google: { cpr: 60, share: .25, head: 30, desc: 90, why: 'Captures active program searches' },
  retargeting: { cpr: 30, share: .12, head: 40, desc: 125, why: 'Re-engages past site visitors' },
  email: { cpr: 10, share: .05, head: 60, desc: 500, why: 'Low-cost reach to known prospects' },
  organic: { cpr: 15, share: .03, head: 80, desc: 500, why: 'Social posts with a small boost' },
};
const PROMISE = /guarantee|you (will|'ll) (be admitted|get in|get a job|earn)|assured|admission is certain|100% (placement|acceptance)/i;

export class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const need = (ok, msg, status = 400) => { if (!ok) throw new AppError(status, msg); };

export function check(a) {
  const c = a.content, errors = [];
  if (PROMISE.test(Object.values(c).join(' '))) errors.push('Text promises admission or outcomes');
  if (a.type === 'ad') {
    const { head, desc } = CHANNELS[a.channel];
    if (c.headline.length > head) errors.push(`Headline exceeds ${head} characters`);
    if (c.description.length > desc) errors.push(`Description exceeds ${desc} characters`);
  }
  if (a.type === 'form' && !(c.fields.split(',').map(f => f.trim()).includes('email_consent') && /email/i.test(c.consentLabel)))
    errors.push('Form needs an email_consent field and a label mentioning email');
  return errors;
}

export const templateProvider = {
  async generate(a, b, n = 0) {
    const cta = ['Register now', 'Save your seat', 'Join us'][n % 3];
    if (a.type === 'form') return { title: `${cta}: ${b.eventType}`, fields: 'name, email, email_consent', consentLabel: 'I agree to receive email from Connected University' };
    if (a.type === 'landing') return { headline: `${b.title}`, body: `${cta} for our ${b.program} ${b.eventType} on ${b.date}. Made for ${b.audience}.` };
    const { head, desc } = CHANNELS[a.channel];
    return { headline: `${cta}: ${b.program}`.slice(0, head), description: `${b.eventType} on ${b.date.slice(0, 10)}. Meet Connected University.`.slice(0, desc) };
  },
};
export const llmProvider = (key, model = process.env.LLM_MODEL || 'claude-haiku-5-5') => ({
  async generate(a, b, n) {
    const base = await templateProvider.generate(a, b, n);
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 1000, messages: [{ role: 'user', content:
        `Rewrite this ${a.channel || a.type} copy. Never promise admission or outcomes. ${a.type === 'ad' ? `Headline max ${CHANNELS[a.channel].head}, description max ${CHANNELS[a.channel].desc} characters.` : ''} Return only JSON with the same keys.\nBrief: ${JSON.stringify(b)}\nCopy: ${JSON.stringify(base)}` }] }),
    });
    need(res.ok, 'LLM request failed', 502);
    const text = (await res.json()).content.map(x => x.text || '').join('');
    try {
      const out = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
      return Object.fromEntries(Object.keys(base).map(k => [k, String(out[k] ?? base[k])]));
    } catch { throw new AppError(502, 'LLM returned invalid JSON'); }
  },
});

// Every action goes through here, so role checks and audit cannot be skipped.
export async function act(db, user, action, body, provider = templateProvider) {
  need(user, 'Sign in first', 401);
  need(user.role === 'marketing', 'Your role cannot use the planner', 403);
  if (action === 'state') return db;
  const log = detail => db.audit.push({ user: user.email, time: new Date().toISOString(), action: detail });
  if (action === 'brief') {
    const keys = ['eventType', 'program', 'title', 'date', 'audience', 'goal', 'budget'];
    need(keys.every(k => String(body[k] ?? '').trim()), 'Fill in every field');
    const brief = Object.fromEntries(keys.map(k => [k, String(body[k])]));
    brief.goal = Number(brief.goal); brief.budget = Number(brief.budget);
    need(brief.goal > 0 && brief.budget > 0, 'Goal and budget must be positive');
    db.campaign = { brief, planApproved: false, launched: false, assets: [],
      options: Object.entries(CHANNELS).map(([channel, c]) => ({ channel, audience: brief.audience, reason: c.why, cpr: c.cpr, budget: Math.floor(brief.budget * c.share), selected: false })) };
    log('edit: created brief');
    return db;
  }
  const c = db.campaign;
  need(c, 'Create a brief first', 409);
  need(!c.launched, 'Campaign already launched', 409);
  if (action === 'plan') {
    const picks = body.picks || [];
    need(picks.length && picks.every(p => CHANNELS[p.channel] && Number.isFinite(p.budget) && p.budget >= 0), 'Pick options with valid budgets');
    need(picks.reduce((s, p) => s + p.budget, 0) <= c.brief.budget, 'Selected total exceeds the paid budget');
    const options = c.options.map(o => { const p = picks.find(x => x.channel === o.channel); return { ...o, selected: !!p, budget: p ? p.budget : o.budget }; });
    const assets = [...options.filter(o => o.selected).map(o => ({ type: 'ad', channel: o.channel })), { type: 'landing' }, { type: 'form' }];
    for (const [i, a] of assets.entries()) Object.assign(a, { id: i, version: 0, approved: false, content: await provider.generate(a, c.brief, 0) });
    need(db.campaign === c && !c.launched, 'Campaign changed, reload', 409);
    Object.assign(c, { options, assets, planApproved: true });
    log('approval: plan');
  } else if (['approve', 'edit', 'regenerate'].includes(action)) {
    const a = c.assets.find(x => x.id === body.id);
    need(a, 'Asset not found', 404);
    const name = `${a.type} ${a.channel || ''}`.trim();
    if (action === 'approve') {
      need(body.version === a.version, 'Asset changed, reload before approving', 409);
      const errors = check(a);
      need(!errors.length, errors.join('; '), 422);
      a.approved = true;
      log(`approval: ${name}`);
    } else {
      const content = action === 'edit'
        ? Object.fromEntries(Object.keys(a.content).map(k => [k, String(body.content?.[k] ?? a.content[k])]))
        : await provider.generate(a, c.brief, a.version + 1);
      need(db.campaign === c && !c.launched, 'Campaign changed, reload', 409);
      Object.assign(a, { content, approved: false, version: a.version + 1 });
      log(`edit: ${action} ${name}`);
    }
  } else if (action === 'launch') {
    need(body.confirm === true, 'Confirm the launch');
    need(c.planApproved && c.assets.every(a => a.approved && !check(a).length), 'Approve every asset first', 409);
    c.launched = true;
    log(`launch: ${c.options.filter(o => o.selected).map(o => o.channel).join(', ')}`);
  } else need(false, 'Unknown action', 404);
  return db;
}
