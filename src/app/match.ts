// Matching typed words against command labels (the command palette).

/** Items whose label and group contain every typed word, best first (a word start beats a middle). */
export function matchCommands<T extends { label: string; group: string }>(list: T[], q: string): T[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const scored: [T, number][] = [];
  for (const c of list) {
    const text = `${c.label} ${c.group}`.toLowerCase();
    let score = 0;
    let ok = true;
    for (const w of words) {
      const i = text.indexOf(w);
      if (i < 0) {
        ok = false;
        break;
      }
      score += i === 0 ? 3 : text[i - 1] === ' ' ? 2 : 1;
    }
    if (ok) scored.push([c, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].label.localeCompare(b[0].label)).map((x) => x[0]);
}
