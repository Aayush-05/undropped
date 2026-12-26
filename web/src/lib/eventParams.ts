// A row can be opened before the debounced search has reached the URL.
// Commit both values together so the late search cannot close the inspector.
export function eventParams(
  current: URLSearchParams,
  search: string,
  selectedId?: string,
) {
  const next = new URLSearchParams(current);
  if (search !== (current.get("q") ?? "")) next.delete("cursor");
  if (search) next.set("q", search);
  else next.delete("q");
  if (selectedId) next.set("id", selectedId);
  else next.delete("id");
  return next;
}
