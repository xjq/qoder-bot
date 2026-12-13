// C161: presentation-layer group chat helpers. The frontend never re-implements shared-core
// rules (roster authority, speaker attribution, relay ordering); these only assist input and
// compare id sets for the declarative member update contract (v16/v17).
export const GROUP_MEMBERS_MAX = 10;
export const GROUP_NAME_MAX = 100;

export function sameIdSet(left, right) {
  const a = new Set(Array.isArray(left) ? left : []);
  const b = new Set(Array.isArray(right) ? right : []);
  return a.size === b.size && [...a].every(id => b.has(id));
}

export function validGroupName(name) {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return trimmed.length > 0 && [...trimmed].length <= GROUP_NAME_MAX
    && trimmed.isWellFormed() && !/\p{Cc}/u.test(trimmed);
}

// Only unarchived ordinary Bots may become members; nested group Bots are rejected by the core.
export function memberCandidates(bots) {
  return (Array.isArray(bots) ? bots : []).filter(bot => bot && typeof bot.id === 'string' && bot.kind !== 'group');
}

// Roster names may be null for unreadable members; they stay visible but cannot be mentioned.
export function mentionableMembers(roster) {
  return (Array.isArray(roster) ? roster : []).filter(member => member && typeof member.botId === 'string'
    && typeof member.name === 'string' && member.name.length > 0);
}

export function memberLabel(member) {
  return typeof member?.name === 'string' && member.name ? member.name : member?.botId || '';
}

// `@` triggers at the start of the draft or after whitespace, and the token ends at whitespace
// or another `@`. IME composition is guarded by the caller, never here.
export function mentionQuery(draft, caret) {
  if (typeof draft !== 'string' || !Number.isInteger(caret) || caret <= 0 || caret > draft.length) return null;
  const start = draft.lastIndexOf('@', caret - 1);
  if (start < 0) return null;
  if (start > 0 && !/\s/u.test(draft[start - 1])) return null;
  const query = draft.slice(start + 1, caret);
  if (/[\s@]/u.test(query) || [...query].length > GROUP_NAME_MAX) return null;
  return { query, start, end: caret };
}

export function matchMembers(roster, query) {
  const needle = query.trim().toLocaleLowerCase();
  const members = mentionableMembers(roster);
  if (!needle) return members;
  return members.filter(member => member.name.toLocaleLowerCase().includes(needle));
}

export function insertMention(draft, range, name) {
  const insertion = `@${name} `;
  return {
    draft: `${draft.slice(0, range.start)}${insertion}${draft.slice(range.end)}`,
    caret: range.start + insertion.length,
  };
}

// Picked members only count while their `@显示名` is still in the sent text; deleting the
// mention drops the botId. Deduplicated and capped exactly like the multipart contract.
export function mentionsForDraft(picked, text) {
  if (!Array.isArray(picked) || typeof text !== 'string') return [];
  const ids = [];
  for (const entry of picked) {
    if (!entry || typeof entry.botId !== 'string' || !entry.botId || typeof entry.name !== 'string' || !entry.name) continue;
    if (!text.includes(`@${entry.name}`) || ids.includes(entry.botId)) continue;
    ids.push(entry.botId);
    if (ids.length >= GROUP_MEMBERS_MAX) break;
  }
  return ids;
}

export function toggleMember(selected, botId) {
  const list = Array.isArray(selected) ? selected : [];
  return list.includes(botId) ? list.filter(id => id !== botId) : [...list, botId];
}