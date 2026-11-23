// ── Who is a mention for? ────────────────────────────────────────────────────
//
// THE DAEMON DOES NOT ANSWER MENTIONS. The canonical Alice does.
//
// The daemon is "alice-daemon": a monitor that watches services and faults.
// The canonical agent is "alice" (alice-001): the conversational Alice, with
// a persona, a conversation history and grounding.
//
// The daemon's replies OPEN with "@" plus the author of the message that
// triggered them, so when the daemon replied to itself, the reply began
// "@eliza-dev" - which the next poll read as a fresh mention, which it
// answered, and the next reply began "@eliza-dev" again. That loop was
// in the fleet chat every two minutes.
//
// Two rules stop it, and they are independent on purpose:
//
//   1. NEVER YOUR OWN MESSAGE. The daemon never answers itself.
//
//   2. THE MESSAGE HAS TO ADDRESS THE DAEMON. A message that merely
//      CONTAINS the string is not addressed to it. This matters more than
//      it looks: the fleet summary quotes recent messages, so one quoted
//      daemon reply is enough for a summary to "mention" the daemon, and a
//      daemon that answers every mention of itself answers itself.
//
// The mention has to OPEN the message. People open with a greeting, an
// emoji or a quote mark, so those are allowed in front of it - but the
// mention itself has to be the first thing said.

// Renamed 2026-11-23: the daemon identifies as Eliza-Dev, so the handle now
// matches. Legacy "@alice-daemon" mentions are still accepted during the
// transition so in-flight habits and queued messages don't go unanswered.
export const ALICE_DAEMON_ID = 'eliza-dev';
export const LEGACY_DAEMON_ID = 'alice-daemon';
export const CANONICAL_ALICE_ID = 'alice';

/**
 * Does this message address the daemon, or merely mention it?
 *
 * "@eliza-dev are you there?"  -> true, it addresses it.
 * "@eliza-dev Daemon is running" -> true, it opens with the mention
 *                                   (it is the daemon's own reply, and
 *                                   rule 1 catches that separately).
 * "@alice-daemon ..." (legacy)  -> true, accepted during transition.
 * "participants: eliza-dev, alice" -> false, it mentions it.
 * "📢 Fleet summary ... @eliza-dev ..." -> false, it quotes one.
 */
export function addressesDaemon(message) {
  const text = String(message || '');
  if (!/@(?:eliza-dev|alice-daemon)\b/i.test(text)) return false;
  // Leading punctuation, emoji and whitespace are allowed: people open with
  // a greeting, and a greeting is not a different conversation.
  return /^\s*[^\p{L}\p{N}]*@(?:eliza-dev|alice-daemon)\b/iu.test(text);
}

/**
 * Would the relay wake the canonical Alice for this message?
 *
 * The relay's mention pattern for "alice" is /@alice\b/i. Under the old
 * handle there was a word boundary between "alice" and "-daemon", so a
 * daemon mention also woke the canonical agent. After the 2026-11-23 rename
 * to "eliza-dev" that coupling is gone BY DESIGN: the daemon answers its own
 * mentions, and the canonical Alice (alice-001) is a separate agent who only
 * answers "@alice". Legacy "@alice-daemon" mentions still wake her.
 */
export function wakesCanonicalAlice(message) {
  return /@alice\b/i.test(String(message || ''));
}
