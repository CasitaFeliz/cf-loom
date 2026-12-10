import { type ChildProcess, spawn } from 'node:child_process';
import type { Ended } from '../commands/index.ts';
import { commandProcessPath } from './command-process.ts';
import type { End } from './ending.ts';
import { frameReaderOf } from './frames.ts';
import { type Streams, statusAfterWriting, type Writer, writerTo } from './writing.ts';

/** What the CLI's process received from the command's: its end, or the throw of reading its frames. */
type Received = { end?: End; failure?: { readonly thrown: unknown } };

/** Runs the command the arguments name in a process of its own, writes what it sends, and returns the status to end with. */
export async function supervisedStatusOf(args: readonly string[]): Promise<number> {
  const streams = { stdout: writerTo(process.stdout), stderr: writerTo(process.stderr) };
  const found: Buffer[] = [];
  const end = await endOf(args, streams, found).catch((thrown: unknown) =>
    crashedEndOf(args, found, thrown),
  );
  streams.stdout.write(end.stdout);
  streams.stderr.write(end.stderr);
  return statusAfterWriting(end.status, streams);
}

/** The end the command's process sent, or, when it ended before it sent one, the end that says how. */
async function endOf(args: readonly string[], streams: Streams, found: Buffer[]): Promise<End> {
  const child = spawn(process.execPath, [...process.execArgv, commandProcessPath, ...args], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  const received = receivedFrom(child, streams.stdout, found);
  const ended = await endedOf(child);
  if (received.failure !== undefined) {
    throw received.failure.thrown;
  }
  if (received.end !== undefined) {
    return received.end;
  }
  const { endedEndOf } = await import('./ending.ts');
  return endedEndOf(args, found, ended);
}

/** Reads the frames the command's process sends: writes each Finding's text and keeps a copy of its bytes. */
function receivedFrom(child: ChildProcess, stdout: Writer, found: Buffer[]): Received {
  const received: Received = {};
  const read = frameReaderOf((frame) => {
    switch (frame.kind) {
      case 'finding':
        stdout.write(frame.text);
        found.push(Buffer.from(frame.finding));
        return;
      case 'end':
        received.end = frame;
        return;
    }
  });
  child.stdio[3]?.on('data', (chunk: Buffer) => {
    if (received.failure !== undefined) {
      return;
    }
    try {
      read(chunk);
    } catch (e) {
      received.failure = { thrown: e };
      child.kill('SIGKILL');
    }
  });
  return received;
}

/** How the command's process ended: the first of a spawn that failed and its close, a signal before a status. */
function endedOf(child: ChildProcess): Promise<Ended> {
  return new Promise((resolve, reject) => {
    child.on('error', (error) => resolve({ kind: 'unstartable', reason: error.message }));
    child.on('close', (status, signal) => {
      if (signal !== null) {
        resolve({ kind: 'signal', signal });
      } else if (status !== null) {
        resolve({ kind: 'status', status });
      } else {
        reject(new Error('the process that runs the command closed with no status and no signal'));
      }
    });
  });
}

/** The end of a throw of the CLI's own process, with what the command found, or without it when that cannot be read. */
async function crashedEndOf(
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
