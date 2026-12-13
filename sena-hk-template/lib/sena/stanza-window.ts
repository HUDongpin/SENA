/**
 * Keep ordinary unit::stanza labels, including literal percent characters.
 * Joining raw IDs containing colons can merge distinct tuples such
 * as (a::b, c) and (a, b::c), inventing co-occurrence and participation.
 */
export function buildSenaStanzaWindowId(unitId: string, stanzaId: string) {
  if (!unitId.includes("::") && !stanzaId.includes("::") && !unitId.endsWith(":") && !stanzaId.startsWith(":")) {
    return `${unitId}::${stanzaId}`;
  }
  // Ordinary keys have exactly one double-colon; this exceptional JSON form
  // has none. Escaping actual colons preserves literal JSON escapes as well.
  return `@sena-window:${JSON.stringify([unitId, stanzaId]).replaceAll(":", "\\u003a")}`;
}
