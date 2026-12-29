/**
 * Which build of the web app, installer or desktop app this is. Vite fills it in when it builds the
 * pages (tools/build-info.ts). The desktop app is made from the same pages, so matching commits mean
 * matching code.
 *
 * The commit matters as much as the version: the website is updated with every merge to `main`,
 * between releases, while the version changes only with a release.
 */
export interface BuildInfo {
  /** The release version in package.json, such as 0.12.0. */
  version: string;
  /** Short commit, or '' when built outside a Git checkout. */
  commit: string;
  /** When that commit was made, as an ISO date, or ''. */
  date: string;
  /** Built from files that differ from the commit. */
  modified: boolean;
}

declare const __REAPER_BUILD__: BuildInfo | undefined;

/** Undefined only where Vite has not run, such as the host tests. */
export const BUILD: BuildInfo | undefined =
  typeof __REAPER_BUILD__ === 'undefined' ? undefined : __REAPER_BUILD__;

/** "Web app 0.12.0", the short form. */
export function versionLabel(app: string, build = BUILD): string {
  return build ? `${app} ${build.version}` : app;
}

/** "9a23435 · Dec 29, 2026", which tells two builds of one version apart. */
export function buildLabel(build = BUILD, locale?: string): string {
  if (!build?.commit) return 'Unknown';
  const parts = [build.commit];
  const date = new Date(build.date);
  if (!Number.isNaN(date.getTime()))
    parts.push(date.toLocaleDateString(locale, { dateStyle: 'medium' }));
  if (build.modified) parts.push('with local changes');
  return parts.join(' · ');
}
