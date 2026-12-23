/**
 * Event-type routing filter, mirroring the Milestone 3 delivery semantics:
 * a comma-separated list of case-insensitive prefixes. An event type
 * matching any prefix fans out to that destination.
 */
export function matchesEventFilter(filter: string, type: string): boolean {
  const prefixes = filter
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const t = type.toLowerCase();
  return prefixes.some((p) => t.startsWith(p));
}
