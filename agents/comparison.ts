/**
 * How Reaper Mesh compares with Meshtastic and MeshCore, from comparison.json. The website's
 * /compare/ page and docs/overview/comparison.md both show this one list. After changing it, run
 * `node tools/comparison.ts` to update the document; a test fails if the two differ.
 */
import data from './comparison.json' with { type: 'json' };

export interface ComparisonRow {
  feature: string;
  /** True when it is built and anyone can use it today. The note says when it is unproven. */
  reaper: boolean;
  meshtastic: boolean;
  meshcore: boolean;
  /** One to three short sentences for someone who has never used any of them. */
  note: string;
}

export interface Comparison {
  /** When the other projects' own documentation was last read. */
  checked: string;
  versions: string;
  groups: { name: string; rows: ComparisonRow[] }[];
  sources: { name: string; links: [title: string, url: string][] }[];
}

export const COMPARISON = data as unknown as Comparison;

const PROJECTS = [
  ['reaper', 'Reaper Mesh'],
  ['meshtastic', 'Meshtastic'],
  ['meshcore', 'MeshCore'],
] as const;

/** The tables and sources in docs/overview/comparison.md. */
export function comparisonMarkdown({ checked, versions, groups, sources }: Comparison): string {
  const mark = (has: boolean) => (has ? '✅' : '❌');
  const tables = groups.map(group =>
    [
      `### ${group.name}`,
      '',
      `| Feature | ${PROJECTS.map(([, name]) => name).join(' | ')} | In plain words |`,
      '| --- | :---: | :---: | :---: | --- |',
      ...group.rows.map(
        row =>
          `| **${row.feature}** | ${PROJECTS.map(([key]) => mark(row[key])).join(' | ')} | ${row.note} |`,
      ),
    ].join('\n'),
  );
  const links = sources.map(
    source =>
      `- **${source.name}:** ${source.links.map(([title, url]) => `[${title}](${url})`).join(', ')}`,
  );
  return [
    `Checked on ${checked}, for ${versions}.`,
    ...tables,
    `### Where this comes from\n\nThe Meshtastic and MeshCore columns come from these pages, read on ${checked}:\n\n${links.join('\n')}`,
  ].join('\n\n');
}

/** The same tables for the website's /compare/ page. */
export function comparisonHtml({ groups }: Comparison, root: string): string {
  const mark = (has: boolean, name: string) =>
    `<td class="mark ${has ? 'yes' : 'no'}"><span class="mark-name" aria-hidden="true">${name}</span><svg class="icon" aria-hidden="true"><use href="${root}assets/icons.svg#${has ? 'check' : 'x'}" /></svg><span class="sr-only">${has ? 'Yes' : 'No'}</span></td>`;
  return groups
    .map(
      group => `<table class="compare">
              <caption>${escapeHtml(group.name)}</caption>
              <thead>
                <tr><th scope="col">Feature</th>${PROJECTS.map(([, name]) => `<th scope="col">${name}</th>`).join('')}<th scope="col">In plain words</th></tr>
              </thead>
              <tbody>
                ${group.rows
                  .map(
                    row =>
                      `<tr><th scope="row">${escapeHtml(row.feature)}</th>${PROJECTS.map(([key, name]) => mark(row[key], name)).join('')}<td class="note">${escapeHtml(row.note)}</td></tr>`,
                  )
                  .join('\n                ')}
              </tbody>
            </table>`,
    )
    .join('\n            ');
}

/** The pages the comparison was checked against, for the website. */
export function comparisonSourcesHtml({ sources }: Comparison): string {
  return sources
    .map(
      source =>
        `<p><strong>${escapeHtml(source.name)}:</strong> ${source.links
          .map(([title, url]) => `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>`)
          .join(', ')}.</p>`,
    )
    .join('\n            ');
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!,
  );
}
