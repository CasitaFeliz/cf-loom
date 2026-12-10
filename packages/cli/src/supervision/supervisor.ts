import type { ChildProcess } from 'node:child_process';
import { type Spawning, spawnedEndOf } from '../child-process/index.ts';
import { commandProcessPath } from './command-process.ts';
import type { End } from './ending.ts';
import { frameReaderOf } from './frames.ts';
import { commandProcessLabel } from './label.ts';
import { type Streams, statusAfterWriting, type Writer, writerTo } from './writing.ts';

/** What the CLI's process received from the command process: nothing final yet, its end, or the throw of reading its frames. */
type Received =
  | { readonly kind: 'reading' }
  | { readonly kind: 'ended'; readonly end: End }
  | { readonly kind: 'failed'; readonly thrown: unknown };

/** Runs the command the arguments name in a process of its own, writes what it sends, and returns the status to end with. */
export async function supervisedStatusOf(args: readonly string[]): Promise<number> {
  const streams = { stdout: writerTo(process.stdout), stderr: writerTo(process.stderr) };
  const found: Buffer[] = [];
  const end = await endOf(args, streams, found).catch((thrown: unknown) =>
    crashedEndWithDecodedFindings(args, found, thrown),
  );
  streams.stdout.write(end.stdout);
  streams.stderr.write(end.stderr);
  return statusAfterWriting(end.status, streams);
}

/** The end the command process sent, or, when it ended before it sent one, the end that says how. */
async function endOf(args: readonly string[], streams: Streams, found: Buffer[]): Promise<End> {
  let receivedSoFar = (): Received => ({ kind: 'reading' });
  const spawning: Spawning = {
    label: commandProcessLabel,
    file: process.execPath,
    args: [...process.execArgv, commandProcessPath, ...args],
    options: { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] },
  };
  const ended = await spawnedEndOf(spawning, (child) => {
    receivedSoFar = receiverOf(child, streams.stdout, found);
  });
  const received = receivedSoFar();
  switch (received.kind) {
    case 'failed':
      throw received.thrown;
    case 'ended':
      return received.end;
    case 'reading': {
      const { endedEndOf } = await import('./ending.ts');
      return endedEndOf(args, found, ended);
    }
  }
}

/**
 * Reads the frames the command process sends on fd 3: writes each finding's text and keeps its
 * bytes; returns what it received so far.
 */
function receiverOf(child: ChildProcess, stdout: Writer, found: Buffer[]): () => Received {
  let received: Received = { kind: 'reading' };
  const read = frameReaderOf((frame) => {
    switch (frame.kind) {
      case 'finding':
        stdout.write(frame.text);
        found.push(frame.finding);
        return;
      case 'end':
        received = { kind: 'ended', end: frame };
        return;
    }
  });
  const channel = child.stdio[3];
  if (channel === null || channel === undefined) {
    throw new Error('the command process has no fd 3');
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

/** The end of a throw of the CLI's own process, with what the command found, or without it when that does not decode. */
async function crashedEndWithDecodedFindings(
  args: readonly string[],
  found: readonly Buffer[],
  thrown: unknown,
): Promise<End> {
  const ending = await import('./ending.ts');
  try {
    return ending.crashedEndOf(args, found, thrown);
  } catch (undecodable) {
    return ending.crashedEndOf(args, [], undecodable);
  }
}
