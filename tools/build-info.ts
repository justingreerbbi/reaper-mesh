// The version and commit that Vite puts in the web app and installer; see agents/build-info.ts.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { BuildInfo } from '../agents/build-info.ts';

const root = new URL('../', import.meta.url);

function git(...args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return ''; // Not a Git checkout, such as a source zip.
  }
}

export function buildInfo(): BuildInfo {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
    version: string;
  };
  return {
    version,
    commit: git('rev-parse', '--short=7', 'HEAD'),
    date: git('log', '-1', '--format=%cI'),
    modified: git('status', '--porcelain', '--untracked-files=no') !== '',
  };
}

/** Vite's `define` option for a page that imports agents/build-info.ts. */
export const defineBuild = () => ({ __REAPER_BUILD__: JSON.stringify(buildInfo()) });
