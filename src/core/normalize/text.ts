/** Trims and collapses internal whitespace (including non-breaking spaces); empty becomes null. */
export function collapseWhitespace(value: string | null): string | null {
  if (value === null) return null;
  const collapsed = value.replace(/\s+/g, " ").trim();
  return collapsed === "" ? null : collapsed;
}
