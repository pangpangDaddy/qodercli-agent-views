export interface MouseClick {
  x: number;
  y: number;
}

export interface ParsedMouseInput {
  recognized: boolean;
  click?: MouseClick;
}

export function parseMouseInput(input: string): ParsedMouseInput {
  const normalized = input.replaceAll('\u001b', '').replaceAll('\u009b', '[');
  const pattern = /\[<(\d+);(\d+);(\d+)([mM])/g;
  let match = pattern.exec(normalized);
  if (!match || match.index !== 0) return { recognized: false };

  let click: MouseClick | undefined;
  do {
    const button = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);
    const isRelease = match[4] === 'm';
    const isMotion = (button & 32) !== 0;
    const isWheel = (button & 64) !== 0;
    if (!isRelease && !isMotion && !isWheel && (button & 3) === 0 && x > 0 && y > 0) {
      click = { x, y };
    }
    match = pattern.exec(normalized);
  } while (match);

  return click ? { recognized: true, click } : { recognized: true };
}
