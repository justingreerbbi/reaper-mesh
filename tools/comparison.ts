// Writes the tables from agents/comparison.json into docs/overview/comparison.md, between its
// comparison markers. The website builds the same tables in tools/build-site.ts.
//
// Usage: node tools/comparison.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { COMPARISON, comparisonMarkdown } from '../agents/comparison.ts';

const path = 'docs/overview/comparison.md';
const page = readFileSync(path, 'utf8');
const next = page.replace(
  /(<!-- comparison:start[^>]*-->\n)[\s\S]*(\n<!-- comparison:end -->)/,
  (_, start: string, end: string) => `${start}\n${comparisonMarkdown(COMPARISON)}\n${end}`,
);
if (!next.includes(comparisonMarkdown(COMPARISON))) throw new Error(`${path} has no markers`);
writeFileSync(path, next);
