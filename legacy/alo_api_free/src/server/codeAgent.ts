/**
 * Restricted Code Agent workspace service.
 *
 * Security model (deliberately narrow):
 * - Workspaces live under ALO_CODE_WORKSPACE_ROOT or <dataDir>/code-workspaces.
 * - Every file path is resolved and proven contained inside its workspace;
 *   absolute paths and `..` escapes are rejected. File sizes are capped.
 * - Commands are FIXED argv arrays executed without a shell (execFile).
 *   Callers choose a kind from an allowlist; they can never supply a command
 *   string, arguments, environment, or shell features.
 * - Every run is time-boxed with capped output and returns structured
 *   evidence (exit code, duration, stdout/stderr excerpts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { getDataDir } from './store.ts';

const MAX_FILE_BYTES = 1_048_576; // 1 MiB per file read/write
const MAX_OUTPUT_CHARS = 65_536;
const MAX_LISTED_FILES = 500;
const SKIP_DIRS = new Set(['node_modules', '.git']);

export function getCodeWorkspaceRoot(): string {
  const override = process.env.ALO_CODE_WORKSPACE_ROOT?.trim();
  return override ? path.resolve(override) : path.join(getDataDir(), 'code-workspaces');
}

export function isValidWorkspaceId(id: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);
}

export function workspaceDir(workspaceId: string): string {
  if (!isValidWorkspaceId(workspaceId)) {
    throw new Error(`Invalid workspace id: ${workspaceId}`);
  }
  return path.join(getCodeWorkspaceRoot(), workspaceId);
}

export function ensureWorkspaceDir(workspaceId: string): string {
  const dir = workspaceDir(workspaceId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Resolve a workspace-relative path and prove it stays inside the workspace. */
export function resolveContainedPath(workspaceId: string, relPath: string): string {
  if (!relPath || relPath.trim().length === 0) {
    throw new Error('Path must not be empty.');
  }
  if (path.isAbsolute(relPath) || relPath.includes('\0')) {
    throw new Error('Absolute paths are not allowed inside a workspace.');
  }
  const base = ensureWorkspaceDir(workspaceId);
  const resolved = path.resolve(base, relPath);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error('Path escapes the workspace boundary.');
  }
  return resolved;
}

export function writeWorkspaceFile(workspaceId: string, relPath: string, content: string): { path: string; bytes: number } {
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_FILE_BYTES) {
    throw new Error(`File content exceeds the ${MAX_FILE_BYTES} byte limit.`);
  }
  const target = resolveContainedPath(workspaceId, relPath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
  return { path: relPath, bytes };
}

export function readWorkspaceFile(workspaceId: string, relPath: string): string {
  const target = resolveContainedPath(workspaceId, relPath);
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error('Path is not a file.');
  if (stat.size > MAX_FILE_BYTES) throw new Error(`File exceeds the ${MAX_FILE_BYTES} byte limit.`);
  return fs.readFileSync(target, 'utf8');
}

export function listWorkspaceFiles(workspaceId: string, relPath = ''): string[] {
  const base = resolveContainedPath(workspaceId, relPath || '.');
  const results: string[] = [];
  const walk = (dir: string): void => {
    if (results.length >= MAX_LISTED_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_LISTED_FILES) return;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) results.push(path.relative(workspaceDir(workspaceId), full));
    }
  };
  walk(base);
  results.sort();
  return results;
}

export type AllowlistedCommand =
  | 'node-version'
  | 'git-init'
  | 'git-status'
  | 'git-diff'
  | 'npm-test'
  | 'npm-lint'
  | 'npm-build';

interface CommandSpec {
  argv: string[];
  timeoutMs: number;
}

const COMMAND_SPECS: Record<AllowlistedCommand, CommandSpec> = {
  'node-version': { argv: ['node', '--version'], timeoutMs: 15_000 },
  'git-init': { argv: ['git', 'init', '-q'], timeoutMs: 30_000 },
  'git-status': { argv: ['git', 'status', '--short'], timeoutMs: 30_000 },
  'git-diff': { argv: ['git', 'diff', '--stat'], timeoutMs: 30_000 },
  'npm-test': { argv: ['npm', 'test', '--silent'], timeoutMs: 180_000 },
  'npm-lint': { argv: ['npm', 'run', 'lint', '--silent'], timeoutMs: 180_000 },
  'npm-build': { argv: ['npm', 'run', 'build', '--silent'], timeoutMs: 300_000 },
};

export const ALLOWLISTED_COMMANDS = Object.keys(COMMAND_SPECS) as AllowlistedCommand[];

export interface CommandRunResult {
  command: AllowlistedCommand;
  argv: string[];
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  ranAt: string;
}

function capOutput(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n…[output truncated]` : text;
}

/**
 * Execute one allowlisted command inside a workspace. No shell is involved:
 * argv[0] is the binary and the remaining entries are its fixed arguments.
 */
export function runAllowlistedCommand(workspaceId: string, command: AllowlistedCommand): Promise<CommandRunResult> {
  const spec = COMMAND_SPECS[command];
  if (!spec) {
    return Promise.reject(new Error(`Command "${command}" is not on the allowlist.`));
  }
  const cwd = ensureWorkspaceDir(workspaceId);
  const [binary, ...args] = spec.argv;
  const started = Date.now();
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      {
        cwd,
        timeout: spec.timeoutMs,
        maxBuffer: MAX_OUTPUT_CHARS * 4,
        shell: false,
        env: {
          PATH: process.env.PATH || '',
          NODE_ENV: 'test',
        },
      },
      (error, stdout, stderr) => {
        const durationMs = Date.now() - started;
        let exitCode: number | null = null;
        let timedOut = false;
        if (error) {
          const anyErr = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
          timedOut = Boolean(anyErr.killed);
          if (typeof anyErr.code === 'number') exitCode = anyErr.code;
        } else {
          exitCode = 0;
        }
        resolve({
          command,
          argv: spec.argv,
          exitCode,
          timedOut,
          durationMs,
          stdout: capOutput(stdout || ''),
          stderr: capOutput(stderr || (error ? error.message : '')),
          ranAt: new Date().toISOString(),
        });
      },
    );
  });
}

export interface VerifyEvidence {
  workspaceId: string;
  ranAt: string;
  passed: boolean;
  runs: CommandRunResult[];
}

/**
 * Independent verification pass: re-runs the workspace's own test and lint
 * commands from scratch and reports raw evidence. Passing requires both to
 * exit 0; a missing/unrunnable package.json honestly fails verification.
 */
export async function verifyWorkspace(workspaceId: string): Promise<VerifyEvidence> {
  const testRun = await runAllowlistedCommand(workspaceId, 'npm-test');
  const lintRun = await runAllowlistedCommand(workspaceId, 'npm-lint');
  const runs = [testRun, lintRun];
  return {
    workspaceId,
    ranAt: new Date().toISOString(),
    passed: runs.every((r) => r.exitCode === 0 && !r.timedOut),
    runs,
  };
}
