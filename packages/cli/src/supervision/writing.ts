import { firstLineOf } from '../child-process/index.ts';

/** How writing to a stream ended: written, closed by its reader, or failed. */
type Written =
  | { readonly kind: 'written' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'failed'; readonly reason: string };

/** A stream the CLI writes text to, which never throws and never waits on a reader that has gone. */
export type Writer = {
  /** Writes the text now, unless the stream has closed or failed. */
  readonly write: (text: Buffer) => void;
  /** Resolves once every write has ended, with how writing went. */
  readonly settled: () => Promise<Written>;
};

/**
 * A writer to a stream, with the one `error` listener that keeps a reader that closed the stream,
 * as `head` does, from crashing the CLI.
 */
export function writerTo(stream: NodeJS.WritableStream): Writer {
  let failure: Error | undefined;
  let last: Promise<void> = Promise.resolve();
  const failed = (error: Error | null | undefined) => {
    failure ??= error ?? undefined;
  };
  stream.on('error', failed);
  return {
    write: (text) => {
      if (text.length === 0 || failure !== undefined) {
        return;
      }
      last = new Promise((resolve) => {
        stream.write(text, (error) => {
          failed(error);
          resolve();
        });
      });
    },
    settled: async () => {
      await last;
      return writtenOf(failure);
    },
  };
}

function writtenOf(failure: Error | undefined): Written {
  if (failure === undefined) {
    return { kind: 'written' };
  }
  const isClosed = 'code' in failure && failure.code === 'EPIPE';
  return isClosed ? { kind: 'closed' } : { kind: 'failed', reason: firstLineOf(failure.message) };
}

/** The two streams the CLI writes to. */
export type Streams = { readonly stdout: Writer; readonly stderr: Writer };

/**
 * The status the CLI ends with once its output is written: the command's, whether or not a
 * reader closed a stream; 3 when a stream failed, with a line on stderr if that still works.
 */
export async function statusAfterWriting(
  status: number,
  { stdout, stderr }: Streams,
): Promise<number> {
  const [out, err] = await Promise.all([stdout.settled(), stderr.settled()]);
  if (out.kind !== 'failed' && err.kind !== 'failed') {
    return status;
  }
  if (out.kind === 'failed') {
    const { textOf } = await import('../commands/index.ts');
    stderr.write(Buffer.from(textOf([`cf-loom cannot write stdout: ${out.reason}`])));
  }
  await stderr.settled();
  return 3;
}
