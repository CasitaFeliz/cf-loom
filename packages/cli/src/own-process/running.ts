import type { ChildProcess } from 'node:child_process';
import { type SpawnedEnded, type Spawning, spawnedEndOf } from '../child-process/index.ts';
import { type End, type FoundFrame, frameReaderOf } from './frames.ts';

/** What the lines of a run call a process that runs the project's code. */
const label = "The process that runs the project's code";

/** What the project's code may have done to end its process, which the exit status alone does not tell apart. */
const endingCauses =
  'a file cf-loom loads, or one it imports, calls process.exit, throws or rejects where nothing catches it, or awaits what never settles';

/**
 * What this process was started with, read once, as this file loads, so before any of the project's
 * code runs and can change it; every process of its own is given it too.
 */
const start = {
  file: process.execPath,
  nodeOptions: [...process.execArgv],
  env: { ...process.env },
};

/** A file of the CLI's that runs the project's code, its arguments, and the folder it runs in when not this process's. */
export type OwnProcess = {
  readonly path: string;
  readonly args: readonly string[];
  readonly cwd?: string;
};

/** How a process of its own ended: with the end it sent, or before it sent one, which the line says. */
export type OwnProcessEnded =
  | { readonly kind: 'ended'; readonly end: End }
  | { readonly kind: 'stopped'; readonly line: string };

/** What was received so far: nothing final yet, the end, or the throw of reading the frames. */
type Received =
  | { readonly kind: 'reading' }
  | { readonly kind: 'ended'; readonly end: End }
  | { readonly kind: 'failed'; readonly thrown: unknown };

/**
 * Runs a file of the CLI's in a process of its own, Node's options passed on and its stdio dropped
 * but for a pipe on fd 3, hands on each finding it sends there as it comes, and says how it ended;
 * bytes no frame begins with stop that process and are thrown.
 */
export async function ranInOwnProcess(
  { path, args, cwd }: OwnProcess,
  onFound: (frame: FoundFrame) => void,
): Promise<OwnProcessEnded> {
  let receivedSoFar = (): Received => ({ kind: 'reading' });
  const spawning: Spawning = {
    label,
    file: start.file,
    args: [...start.nodeOptions, path, ...args],
    options: { cwd, env: start.env, stdio: ['ignore', 'ignore', 'ignore', 'pipe'] },
  };
  const ended = await spawnedEndOf(spawning, (child) => {
    receivedSoFar = receiverOf(child, onFound);
  });
  const received = receivedSoFar();
  switch (received.kind) {
    case 'failed':
      throw received.thrown;
    case 'ended':
      return received;
    case 'reading':
      return { kind: 'stopped', line: stoppedLineOf(ended) };
  }
}

/** The line of a process that ended before it sent its end. */
function stoppedLineOf(ended: SpawnedEnded): string {
  switch (ended.kind) {
    case 'status':
      return `The project's code ended the run with exit status ${ended.status}: ${endingCauses}`;
    case 'failed':
      return ended.message;
    case 'unrunnable':
      return `${label} cannot be run: ${ended.reason}`;
  }
}

/** Reads the frames a process sends on fd 3: hands on each finding, and returns what it received so far. */
function receiverOf(child: ChildProcess, onFound: (frame: FoundFrame) => void): () => Received {
  let received: Received = { kind: 'reading' };
  const read = frameReaderOf((frame) => {
    switch (frame.kind) {
      case 'finding':
        onFound(frame);
        return;
      case 'end':
        received = { kind: 'ended', end: frame };
        return;
    }
  });
  const channel = child.stdio[3];
  if (channel === null || channel === undefined) {
    throw new Error("the process that runs the project's code has no fd 3");
  }
  channel.on('data', (chunk: Buffer) => {
    if (received.kind === 'failed') {
      return;
    }
    try {
      read(chunk);
    } catch (e) {
      received = { kind: 'failed', thrown: e };
      child.kill('SIGKILL');
    }
  });
  return () => received;
}
