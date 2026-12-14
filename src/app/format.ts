// Display formatting helpers.

export function formatYear(y: number): string {
  const a = Math.abs(y);
  if (a >= 1e9) return `${(y / 1e9).toFixed(a >= 1e10 ? 1 : 2)} Gyr`;
  if (a >= 1e6) return `${(y / 1e6).toFixed(a >= 1e8 ? 0 : 1)} Myr`;
  if (a >= 1e4) return `${(y / 1e3).toFixed(0)} kyr`;
  return `${Math.round(y).toLocaleString('en-US')} yr`;
}

export function formatRate(yps: number): string {
  if (!isFinite(yps) || yps <= 0) return '—';
  return `${formatYear(yps).replace(' yr', ' yr')}/s`;
}

export function formatElev(m: number): string {
  return `${Math.round(m).toLocaleString('en-US')} m`;
}

export function titleCase(s: string): string {
  return s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function eraLabel(era: string, surfaceK: number, oceans: boolean): string {
  if (era === 'formation') return surfaceK > 1300 ? 'Formation · magma ocean' : 'Formation';
  if (era === 'geologic') return oceans ? 'Geologic · oceans' : 'Geologic · cooling';
  return titleCase(era);
}
