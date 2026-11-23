#!/usr/bin/env node
// Guards the split between the two Alices.
//
// THE DAEMON IS A MONITOR. THE CANONICAL AGENT IS THE CONVERSATION.
//
// "alice-daemon" watches services and faults and raises them. "alice"
// (alice-001) is the conversational Alice: persona, conversation history,
// grounding.
//
// The daemon used to do both, and the two halves fought each other.
//
//   - Its replies OPEN with "@" plus the author of the message that
//     triggered them. So when it replied to itself, the reply began
//     "@alice-daemon"; the next poll saw a fresh mention; it answered that
//     too; the next reply began "@alice-daemon" again. A loop with a
//     language model in it, in the fleet chat every two minutes.
//
//   - It spoke in the canonical Alice's voice - "I'm Alice, a sidecar
//     agent", signed "-Alice". alice-001 called that an identity-drifting
//     process that needed grounding, reset or removal.
//
//   - And it announced "Cycle: undefined. Last run: never" about a cycle
//     that had run minutes earlier, because it read its own cadence from a
//     shared-context key nobody had ever written.
//
// The fix is by FUNCTION, not by disabling the daemon: it keeps raising
// faults, it gives up answering mentions, and it leaves the mention where
// the canonical Alice can find it.
import { readFileSync } from 'node:fs';
import { addressesDaemon, wakesCanonicalAlice, ALICE_DAEMON_ID } from '../lib/alice-mentions.mjs';

let fails = 0;
const check = (label, cond, detail) => {
  if (cond) { console.log('  PASS  ' + label); return; }
  fails++;
  console.log('  FAIL  ' + label + (detail !== undefined ? `  -> ${JSON.stringify(detail)}` : ''));
};
const section = t => console.log('\n=== ' + t + ' ===');

const alice = readFileSync(new URL('../alice.mjs', import.meta.url), 'utf8');
const firehose = readFileSync(new URL('../lib/fleet-firehose.mjs', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');

// The comments in this file EXPLAIN the old behaviour by quoting it, so a
// check that reads the whole file finds the quotes and calls them code.
// Strip the comments and look at what runs.
const codeOnly = (text) => text
  .split('\n')
  .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
  .join('\n');
const aliceCode = codeOnly(alice);
const firehoseCode = codeOnly(firehose);

section('a mention has to ADDRESS the daemon, not merely mention it');
{
  check('a message that opens with the mention addresses it',
    addressesDaemon('@eliza-dev are you there?') === true);
  check('a greeting before the mention is still a mention',
    addressesDaemon('@eliza-dev status?') === true);
  check('the legacy handle is still accepted during the transition',
    addressesDaemon('@alice-daemon are you there?') === true);
  check('a summary that quotes a mention only mentions it',
    addressesDaemon('📢 Fleet summary - discussion (eliza-dev: 8, alice: 3)') === false);
  check('a quote of somebody else is not addressed to it',
    addressesDaemon('eliza said "@eliza-dev are you there?" - I would check') === false);
  check('a message with no mention is not addressed to it',
    addressesDaemon('the relay is up') === false);
  check('and it is not addressed to a different agent',
    addressesDaemon('@alice are you there?') === false);
}

section('the daemon never answers itself');
{
  check('the guard is in the code',
    /m\.agent === ALICE_ID/.test(aliceCode), 'the daemon must skip its own messages');
  check('and it uses the shared id',
    /const ALICE_ID = ALICE_DAEMON_ID/.test(aliceCode));
  check('the shared id is the daemon, not the canonical agent',
    ALICE_DAEMON_ID === 'eliza-dev');
}

section('the daemon does not answer mentions at all');
{
  check('there is no reply path left',
    !/postToFleetChat\(dataReply\)/.test(aliceCode), 'the daemon must not post a reply');
  check('and no model prompt that would be one',
    !/You are Alice/.test(aliceCode), 'the daemon must not speak as the canonical agent');
  check('it does not sign itself as Alice',
    !/-Alice/.test(aliceCode) && !/signed.*Alice/.test(aliceCode));
  check('it leaves the mention for the canonical Alice instead',
    /handOffToCanonicalAlice/.test(aliceCode));
  check('and it writes it somewhere the canonical Alice reads',
    /action: 'write'/.test(aliceCode) && /alice-daemon-mentions/.test(aliceCode));
}

section('nobody is left unanswered');
{
  check('a legacy-handle mention still wakes the canonical Alice',
    wakesCanonicalAlice('@alice-daemon are you there?') === true);
  check('the new handle is the daemon\'s own (Alice is not the daemon)',
    wakesCanonicalAlice('@eliza-dev are you there?') === false);
  check('the relay uses that same pattern',
    /new RegExp\(`@\$\{name\}\\\\b`, 'i'\)/.test(server),
    'the relay mention pattern must be the one the test assumes');
  check('and the canonical Alice is wired to answer mentions',
    /shouldSpeak\('alice'\)/.test(server));
}

section('the daemon keeps the job it is good at');
{
  check('it still watches the activity intelligence',
    /async function checkActivityIntelligence\(\)/.test(aliceCode));
  check('and the cycle still calls it',
    /await checkActivityIntelligence\(\)/.test(aliceCode));
  check('it still announces the faults to the fleet',
    /Activity intelligence/.test(aliceCode));
  check('and it still opens a task for the worst one',
    /INTEL/.test(aliceCode));
}

section('the daemon knows what it is');
{
  check('it publishes its own cycle cadence',
    /writeSharedContext\('alice-autopilot-cycle'/.test(aliceCode),
    'an empty key must not be reported as "undefined"');
  check('it reads the real last cycle from the ledger',
    /readCycleMark\(\)/.test(aliceCode));
  check('and it no longer reports "undefined" about itself',
    !/state\.cycle \|\| 'undefined'/.test(aliceCode));
  check('nor "Last run: never"',
    !/state\.lastRun \|\| 'Never'/.test(aliceCode));
}

section('it does not call itself Alice');
{
  // The board showed one agent called "Alice" - the daemon - while the real
  // Alice was nowhere on the list. It also claimed a job it does not do.
  check('the heartbeat name is not "Alice"',
    !/const ALICE_NAME = 'Alice'/.test(aliceCode));
  check('and it is something true',
    /const ALICE_NAME = 'Fleet Monitor'/.test(aliceCode));
  check('the role is not brand management',
    !/role: 'brand_management'/.test(aliceCode) && !/role: 'brand_management'/.test(aliceCode));
  check('and it does not claim capabilities it lacks',
    !/brand-review/.test(aliceCode) && !/content-approval/.test(aliceCode));
  check('the cycle post does not say "Alice cycle"',
    !/Alice cycle/.test(aliceCode) && !/Alice cycle/.test(firehoseCode));
  check('nor does a service transition',
    !/`Alice: /.test(firehoseCode));
  check('the fleet posts name the monitor',
    /Monitor cycle/.test(firehoseCode) && /`Monitor: /.test(firehoseCode));
}

section('there is no language model left in the monitor\'s posts');
{
  // The synthesis engine had no callers, but it was exported, and its
  // prompt told a local model to speak as Alice. A monitor that posts what
  // it measured does not need a model at all.
  check('the synthesis engine is gone',
    !/synthesizeAndPost/.test(firehoseCode));
  check('and so is the model call behind it',
    !/ollamaGenerate/.test(firehoseCode));
  check('nothing in the firehose asks a model to speak',
    !/You are Alice/.test(firehoseCode));
  check('the file still says there is no LLM in the hot path',
    /no LLM in the hot path/.test(firehose));
}

console.log(fails === 0
  ? '\n  the daemon monitors, the canonical agent speaks, and neither speaks for the other'
  : `\n  ${fails} check(s) FAILED`);
process.exitCode = fails === 0 ? 0 : 1;
