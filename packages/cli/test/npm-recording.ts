import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inheritedPath } from './npm-environment.ts';
import { anNpmPathWith } from './stub-npm.ts';

/** A call the recording npm got: its arguments, and the sha512 digest (base64) of the tarball a `pack --pack-destination` wrote there. */
export type RecordedNpmCall = {
  readonly args: readonly string[];
  readonly packedSha512: string | null;
};

/** An `npm` that records its calls, the PATH that finds it before the real one, and the variable it reads. */
export type RecordingNpm = {
  readonly path: string;
  readonly env: Readonly<Record<string, string>>;
  readonly calls: () => readonly RecordedNpmCall[];
};

/** The variable the recording npm reads: where it logs. */
const callsVariable = 'CF_LOOM_NPM_CALLS';

const script = [
  '#!/usr/bin/env node',
  "const { appendFileSync, readdirSync, readFileSync } = require('node:fs');",
  "const { join } = require('node:path');",
  "const { createHash } = require('node:crypto');",
  "const { spawnSync } = require('node:child_process');",
  'const args = process.argv.slice(2);',
  "const at = args.indexOf('--pack-destination');",
  "const destination = args[0] === 'pack' && at !== -1 ? args[at + 1] : undefined;",
  'const before = destination === undefined ? [] : readdirSync(destination);',
  `const real = { ...process.env, PATH: ${JSON.stringify(inheritedPath)} };`,
  "const ran = spawnSync('npm', args, { stdio: 'inherit', env: real });",
  'const added = destination === undefined ? [] : readdirSync(destination).filter((name) => !before.includes(name));',
  'const bytes = added.length === 1 ? readFileSync(join(destination, added[0])) : undefined;',
  "const sha = bytes === undefined ? null : createHash('sha512').update(bytes).digest('base64');",
  `appendFileSync(process.env.${callsVariable}, JSON.stringify({ args, packedSha512: sha }) + '\\n');`,
  'process.exit(ran.status ?? 1);',
].join('\n');

/** An `npm` in `folder` that appends each call to a log and then runs the npm the developer has. */
export function anNpmRecording(folder: string): RecordingNpm {
  const bin = join(folder, 'recording-npm');
  const log = join(folder, 'npm-calls.jsonl');
  mkdirSync(bin);
  const path = anNpmPathWith(bin, script);
  const calls = () =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  return { path, env: { [callsVariable]: log }, calls };
}
