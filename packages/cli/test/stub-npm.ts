import { chmodSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { inheritedPath } from './npm-environment.ts';
import type { Lab } from './npm-lab.ts';

/** The lines that pass the call on to the npm the developer has. */
export const developersNpm = `PATH='${inheritedPath}'\nexport PATH\nnpm "$@"`;

/** The PATH that finds `script`, written as an executable `npm` in `folder`, before the npm the developer has. */
export function anNpmPathWith(folder: string, script: string): string {
  writeFileSync(join(folder, 'npm'), script);
  chmodSync(join(folder, 'npm'), 0o755);
  return `${folder}${delimiter}${inheritedPath}`;
}

/** The PATH that finds, first, an `npm` that runs the shell script `body`, a new folder of the lab holding it. */
export function aStubNpm(lab: Lab, body: string): string {
  return anNpmPathWith(lab.aFolder(), `#!/bin/sh\n${body}\n`);
}

/**
 * The PATH that finds, first, an `npm` that runs the developer's npm and, when it publishes, prints
 * instead what the JavaScript expression `printing` gives of `report`, the report npm printed.
 */
export function anNpmRewritingPublish(lab: Lab, printing: string): string {
  const script = [
    '#!/usr/bin/env node',
    "const { spawnSync } = require('node:child_process');",
    'const args = process.argv.slice(2);',
    `const env = { ...process.env, PATH: ${JSON.stringify(inheritedPath)} };`,
    "const stdio = ['inherit', 'pipe', 'inherit'];",
    "const ran = spawnSync('npm', args, { env, stdio, encoding: 'utf8' });",
    "if (args[0] !== 'publish' || ran.status !== 0) {",
    '  process.stdout.write(ran.stdout);',
    '  process.exit(ran.status ?? 1);',
    '}',
    'const printed = JSON.parse(ran.stdout);',
    "const report = typeof printed.integrity === 'string' ? printed : Object.values(printed)[0];",
    `process.stdout.write(JSON.stringify(${printing}));`,
  ].join('\n');
  return anNpmPathWith(lab.aFolder(), script);
}
