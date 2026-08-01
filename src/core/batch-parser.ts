import fs from 'node:fs';
import path from 'node:path';

export function parseBatchText(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const commands: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    commands.push(trimmed);
  }
  return commands;
}

/**
 * Resolve filePath under batchRoot. Rejects path escape.
 */
export function resolveBatchPath(filePath: string, batchRoot: string): string {
  const root = path.resolve(batchRoot);
  const resolved = path.resolve(root, filePath);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    // On Windows absolute rel can happen if different drive
    if (!resolved.startsWith(root) && path.resolve(resolved) !== root) {
      throw new Error(`Batch file path escapes batch root: ${filePath}`);
    }
  }
  // Extra check for .. segments
  if (rel.split(path.sep).includes('..')) {
    throw new Error(`Batch file path escapes batch root: ${filePath}`);
  }
  if (!resolved.startsWith(root) && resolved !== root) {
    // Windows drive-letter safe compare
    const rootNorm = root.toLowerCase();
    const resNorm = resolved.toLowerCase();
    if (!resNorm.startsWith(rootNorm)) {
      throw new Error(`Batch file path escapes batch root: ${filePath}`);
    }
  }
  return resolved;
}

export function loadBatchFile(filePath: string, batchRoot: string): string[] {
  const resolved = resolveBatchPath(filePath, batchRoot);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Batch file not found: ${resolved}`);
  }
  const text = fs.readFileSync(resolved, 'utf8');
  return parseBatchText(text);
}
