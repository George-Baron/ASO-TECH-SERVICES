// Pure helpers shared by the ASO-TECH edge functions. No network, no database: tested with `node --test`.
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}
export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
// Webhook signature: header value "t=<unix seconds>,v1=<hmac of `${t}.${body}`>"
export async function signWebhook(secret, body, ts = Math.floor(Date.now() / 1000)) {
  return `t=${ts},v1=${await hmacHex(secret, `${ts}.${body}`)}`;
}
export async function verifyWebhook(secret, body, header, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header || '');
  if (!m) return false;
  if (Math.abs(nowSec - Number(m[1])) > toleranceSec) return false;
  return safeEqual(await hmacHex(secret, `${m[1]}.${body}`), m[2]);
}
export function bearer(h) {
  const m = /^Bearer\s+(asot_[0-9a-f]{48})$/.exec(h || '');
  return m ? m[1] : null;
}
export const BLOCKED = ['employees', 'attend', 'leaves', 'payruns', 'users', '_settings', 'sessions', 'audit'];
export const LEDGER = ['journals', 'moves', 'audit'];
// May this key do this to this collection? method is GET or a write method.
export function allowed(key, coll, method) {
  if (!key || key.active === false) return false;
  if (BLOCKED.includes(coll)) return false;
  if (!Array.isArray(key.collections) || !key.collections.includes(coll)) return false;
  if (method === 'GET') return true;
  return key.can_write === true && !LEDGER.includes(coll);
}
export function backoffMinutes(attempts) {
  return attempts >= 6 ? null : 2 ** attempts;
}
const PRI = ['low', 'normal', 'high', 'urgent'];
const ROLE = ['manager', 'purchasing', 'warehouse', 'sales', 'accounts'];
// The model's answer is untrusted text. Accept only a small, strictly shaped list; drop anything else.
export function validateProposals(raw, max = 10) {
  let j = raw;
  if (typeof raw === 'string') {
    const s = raw.indexOf('['), e = raw.lastIndexOf(']');
    if (s < 0 || e < s) return { ok: [], rejected: 1 };
    try { j = JSON.parse(raw.slice(s, e + 1)); } catch { return { ok: [], rejected: 1 }; }
  }
  if (!Array.isArray(j)) return { ok: [], rejected: 1 };
  const ok = []; let rejected = 0;
  for (const p of j) {
    const good = p && typeof p === 'object' && typeof p.title === 'string' && p.title.trim().length >= 5 && p.title.length <= 120
      && typeof p.why === 'string' && p.why.length <= 500 && PRI.includes(p.priority) && ROLE.includes(p.owner_role)
      && Number.isInteger(p.due_in_days) && p.due_in_days >= 1 && p.due_in_days <= 14;
    if (good && ok.length < max) ok.push({ title: p.title.trim(), why: p.why.trim(), priority: p.priority, owner_role: p.owner_role, due_in_days: p.due_in_days });
    else rejected++;
  }
  return { ok, rejected };
}
const day = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// Builds a task in the exact shape the app's Operations module reads. Deterministic id: one per title per day.
export async function taskFromProposal(p, branchId, today, nowMs, seqNo) {
  const id = 'TA_ai_' + (await sha256Hex(p.title.toLowerCase() + ':' + today)).slice(0, 16);
  return {
    id, no: seqNo, branchId, kind: 'ai', key: 'ai:' + id, title: p.title, desc: p.why + ' (suggested by the AI planner, please check the facts before acting)',
    priority: p.priority, owner: '', ownerRole: p.owner_role, due: day(today, p.due_in_days), status: 'open', createdBy: 'AI planner',
    created: today, comments: [], evidence: '', esc: 0, ref: null, t: nowMs, u: nowMs,
  };
}
