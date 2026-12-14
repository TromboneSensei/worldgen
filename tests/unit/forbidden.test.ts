// Kill criterion: no clocks, Math.random or engine-dependent math in simulation code.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const BANNED: [RegExp, string][] = [
  [/Math\.random/, 'Math.random'],
  [/\bDate\b/, 'Date'],
  [/performance\.now/, 'performance.now'],
  [/\bcrypto\b/, 'crypto'],
  [/Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|cbrt|hypot)\b/, 'engine-dependent Math'],
  [/[^*/]\*\*[^*/]/, 'the ** operator'],
];

describe('simulation code purity', () => {
  it('src/sim uses only deterministic APIs', () => {
    const problems: string[] = [];
    for (const f of files('src/sim')) {
      const src = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')
        .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");
      for (const [re, name] of BANNED) if (re.test(src)) problems.push(`${f}: ${name}`);
    }
    expect(problems).toEqual([]);
  });
});
