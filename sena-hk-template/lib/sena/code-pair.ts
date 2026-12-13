/** Reversible unordered pair identities; ordinary code IDs retain their historical bytes. */
export function buildSenaCodePairId(left: string, right: string) {
  const members = left < right ? [left, right] : [right, left];
  if (!left.includes("|") && !right.includes("|")) return members.join("|");
  // Legacy ordinary pairs contain exactly one pipe. The exceptional form has
  // none, so even IDs resembling this prefix cannot collide with it. JSON
  // quoting preserves literal escapes and every JavaScript string losslessly.
  return `@sena-pair:${JSON.stringify(members).replaceAll("|", "\\u007c")}`;
}

export function senaCodePairMembers(pair: string) {
  return pair.includes("|") ? pair.split("|") : JSON.parse(pair.slice("@sena-pair:".length)) as string[];
}
