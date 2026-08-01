import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Single source of truth for package version (reads package.json at runtime).
 * Works from both `src/` (tsx) and `dist/` (compiled).
 */
function loadVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = join(here, '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
    return pkg.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const PACKAGE_VERSION = loadVersion();
export const PRO_TAG = `${PACKAGE_VERSION}-dist`;
