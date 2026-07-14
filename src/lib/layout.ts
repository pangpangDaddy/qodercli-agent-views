export const TERMINAL_GUARD_LINES = 1;

export function sessionLineBudget(termHeight: number, fixedLines: number): number {
  return Math.max(3, termHeight - fixedLines - TERMINAL_GUARD_LINES);
}

export function selectedViewIndex(
  items: Array<{ key: string; kind: string }>,
  selectedKey: string | null,
): number {
  const requested = selectedKey ? items.findIndex(item => item.key === selectedKey) : -1;
  if (requested >= 0) return requested;
  return Math.max(0, items.findIndex(item => item.kind === 'session'));
}
