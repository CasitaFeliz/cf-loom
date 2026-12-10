import { type ChildProcess, type SpawnOptions, spawn } from 'node:child_process';
import { type Unrunnable, unrunnableOf } from './child-process.ts';

/** How a program started with `spawn` ended: the exit status it ended with, the signal that stopped it, or why it could not be started. */
export type SpawnedEnded =
  | { readonly kind: 'status'; readonly status: number }
  | { readonly kind: 'signal'; readonly signal: string }
  | Unrunnable;

/** A program to start with `spawn`, with no shell. */
export type Spawning = {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
};

/**
 * Starts a program, hands it to `watch` before it can end, and says how it ended: a start that
 * throws, as under Node's permission model, or that fails later, is unrunnable, a signal comes
 * before a status.
 */
export function spawnedEndOf(
  { file, args, options }: Spawning,
  watch: (child: ChildProcess) => void,
): Promise<SpawnedEnded> {
  let child: ChildProcess;
  try {
    child = spawn(file, [...args], { ...options, shell: false });
  } catch (e) {
    return Promise.resolve(unrunnableOf(e instanceof Error ? e : new Error(String(e))));
  }
  const ended = endedOf(child);
  watch(child);
  return ended;
}

function endedOf(child: ChildProcess): Promise<SpawnedEnded> {
  return new Promise((resolve, reject) => {
    child.on('error', (error) => resolve(unrunnableOf(error)));
    child.on('close', (status, signal) => {
      if (signal !== null) {
        resolve({ kind: 'signal', signal });
      } else if (status !== null) {
        resolve({ kind: 'status', status });
      } else {
        reject(new Error(`${child.spawnfile} closed with no status and no signal`));
      }
    });
  });
}
