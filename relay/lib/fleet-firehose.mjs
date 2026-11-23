#!/usr/bin/env node
/**
 * fleet-firehose.mjs — Terse operational posts for the fleet monitor
 *
 * Three jobs, in priority order:
 *   1. diffAndPostServices(state, current) — single post per service status
 *      transition. "supabase: down -> up (DNS recovered)". No flood, no
 *      essays. Empty when nothing changed.
 *   2. postCycleDelta(state, current, emailStats) — at end of each cycle,
 *      a 2-line terse post ONLY when something changed since the last
 *      cycle (services, emails, errors). Otherwise silent.
 *   3. summarizeGoalStatus(goalsFile) — daily 9am goal-tender (out of
 *      scope for the foundation build; stub returns null).
 *
 * All posts are operational and terse. No opinions, no LLM in the hot path.
 * Format is fixed so it parses cleanly in fleet chat.
 *
 * 2026-11-23: the Ollama synthesis engine was removed. It had no callers,
 * and its prompt asked a local model to speak as Alice — a monitor that
 * posts what it measured does not need a model at all.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', '..', 'relay-data');
const RELAY_URL = 'http://localhost:8080';

async function postFleetMessage(message) {
  try {
    const r = await fetch(`${RELAY_URL}/api/fleet-chat/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: 'eliza-dev', message, channel: 'fleet' }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Stable string key for one service's status. Used to diff transitions.
function serviceKey(s) {
  return `${s.service}:${s.status}`;
}

export function diffServices(prev, current) {
  if (!Array.isArray(prev) || prev.length === 0) return []; // first run: skip
  const out = [];
  const curMap = new Map(current.map(s => [s.service, s]));
  for (const c of current) {
    const p = prev.find(x => x.service === c.service);
    if (!p) continue; // new service — don't post on first sighting
    if (p.status !== c.status) {
      out.push({ service: c.service, from: p.status, to: c.status, detail: c.detail });
    }
  }
  return out;
}

export async function postServiceTransitions(transitions) {
  if (!transitions || transitions.length === 0) return { posted: 0 };
  let posted = 0;
  for (const t of transitions) {
    const arrow = t.from ? `${t.from} -> ${t.to}` : t.to;
    const msg = `Monitor: ${t.service} ${arrow}${t.detail ? ' (' + t.detail.slice(0, 80) + ')' : ''}`;
    const r = await postFleetMessage(msg);
    if (r.ok) posted++;
  }
  return { posted };
}

// End-of-cycle terse post — only when something changed since the
// previous cycle. Returns true if a post was made.
export async function postCycleDelta(prevState, currentServices, emailStats) {
  if (!prevState || !prevState.lastServices) return { posted: false, reason: 'no_prev' };
  const transitions = diffServices(prevState.lastServices, currentServices);
  const prevEmail = prevState.lastEmailParse;
  const emailChanged = emailStats && (
    !prevEmail ||
    prevEmail.parsed !== emailStats.parsed ||
    prevEmail.errors !== emailStats.errors
  );

  // Build the terse line. Operational, structured, no narrative.
  const ok = currentServices.filter(s => s.status === 'ok').length;
  const total = currentServices.length;
  const bad = currentServices.filter(s => s.status !== 'ok');
  // List each service with its status so there's no ambiguity
  const serviceList = currentServices.map(s => s.service + '(' + s.status + ')').join(', ');
  const badStr = bad.length
    ? '. Issues: ' + bad.map(s => s.service + ' (' + s.status + ')').join(', ')
    : '';
  const cycle = (prevState.cycle || 0) + 1;
  const emailPart = emailStats
    ? ` | Emails: ${emailStats.parsed} parsed, ${emailStats.errors} errors`
    : '';

  // Three triggers, in priority:
  //  (a) any service transitioned — must post (transitions are signal)
  //  (b) email parse result changed — must post (parses are signal)
  //  (c) issues are still present and haven't been posted in last 3 cycles
  //      — keep the watch visible without spamming
  const hasIssues = bad.length > 0;
  const lastIssuePost = prevState.lastIssuePostCycle || 0;
  const issueStale = hasIssues && (cycle - lastIssuePost) >= 3;

  if (transitions.length === 0 && !emailChanged && !issueStale) {
    return { posted: false, reason: 'no_change' };
  }

  const msg = `Monitor cycle ${cycle}: ${ok}/${total} services ok — [${serviceList}]${emailPart}${badStr}`;
  const r = await postFleetMessage(msg);
  if (r.ok) {
    return { posted: true, transitions: transitions.length, emailChanged, issueStale };
  }
  return { posted: false, reason: 'send_failed' };
}

export function shouldUpdateIssuePost(state, cycle) {
  // Marks a cycle number as "we last told the fleet about persistent issues here"
  state.lastIssuePostCycle = cycle;
}

// Stub for the daily goal-tender. Out of scope for the foundation build;
// left here so the import path is stable.
export async function postGoalTender() {
  return { posted: false, reason: 'not_implemented_foundation' };
}
