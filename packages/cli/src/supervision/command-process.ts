import { fileURLToPath } from 'node:url';

/** This file, the entry of the command process, which runs a command, and so the project's code. */
export const commandProcessPath = fileURLToPath(import.meta.url);

if (process.argv[1] === commandProcessPath) {
  const { runSendingFrames } = await import('./command-run.ts');
  await runSendingFrames(process.argv.slice(2));
}
