import { type End, ranInOwnProcess } from '../own-process/index.ts';
import { commandProcessPath } from './command-process.ts';
import { type Streams, statusAfterWriting, writerTo } from './writing.ts';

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

/** The end the command process sent, each finding's text written and its bytes kept as they came, or, when it ended before it sent one, the end that says how. */
async function endOf(args: readonly string[], streams: Streams, found: Buffer[]): Promise<End> {
  const ran = await ranInOwnProcess({ path: commandProcessPath, args }, ({ text, finding }) => {
    streams.stdout.write(text);
    found.push(finding);
  });
  switch (ran.kind) {
    case 'ended':
      return ran.end;
    case 'stopped': {
      const { stoppedEndOf } = await import('./ending.ts');
      return stoppedEndOf(args, found, ran.line);
    }
  }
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
