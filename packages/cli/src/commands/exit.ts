import { join } from 'node:path';
import { type Failure, failureLineOf } from '@cf-loom/contract/internal';
import { oneLineOf } from '../loading/index.ts';
import {
  type BuiltProject,
  type Committed,
  committedComparisonOf,
  type FileOf,
  type ProjectFailure,
  snapshotFile,
} from '../project/index.ts';

/** The package folder of the CLI, where its sources or its build sit, so a throw names the file in it. */
const packageRoot = join(import.meta.dirname, '..', '..');

/**
 * The exit statuses of the CLI's README: done, the check failed, a Breaking Change Approval is
 * needed, a tooling error.
 */
export type ExitStatus = 0 | 1 | 2 | 3;

/** The fields of a `--json` document beside its `format` and `status`. */
export type Document = Readonly<Record<string, unknown>>;

/**
 * What a command ends with: its exit status, the lines it prints on each stream and the fields its
 * last step adds to the document `--json` prints instead of its stdout lines.
 */
export type Exit = {
  readonly status: ExitStatus;
  readonly stdout: readonly string[];
  readonly stderr: readonly string[];
  readonly document?: Document;
};

/** A command that ended before it did its work, with the exit it ends with. */
export type Stopped = { readonly kind: 'stopped'; readonly exit: Exit };

/** A command that did what was asked, with the lines that say what it did and the document that says it. */
export function done(lines: readonly string[], document: Document): Exit {
  return { status: 0, stdout: lines, stderr: [], document };
}

/** A command whose check failed: a Change refused, a broken rule, or a generated file that differs. */
export function checkFailed(lines: readonly string[]): Exit {
  return { status: 1, stdout: [], stderr: lines };
}

/** A command that could not run: the configuration, a file it loads, or how it was called. */
export function toolingError(message: string): Exit {
  return { status: 3, stdout: [], stderr: [message] };
}

/** The line of a throw, which is a bug of cf-loom. */
export function crashedLineOf(thrown: unknown): string {
  return `cf-loom failed: ${oneLineOf(thrown, packageRoot)}`;
}

/** A project that could not be built, as the command ends: its rules broken, or a tooling error. */
export function failureExitOf(failure: ProjectFailure): Exit {
  switch (failure.kind) {
    case 'invalid':
      return checkFailed(failure.failures.map((broken) => lineOf(broken, failure.fileOf)));
    case 'tooling':
      return toolingError(failure.message);
  }
}

/** A failure on one line, the file that exports its declaration first when the project's files say. */
function lineOf(broken: Failure, fileOf: FileOf): string {
  const file = fileOf(broken.declaration);
  const line = failureLineOf(broken);
  return file === undefined ? line : `${file}: ${line}`;
}

/** The stop of a command that works from the committed Snapshot when it is no JSON, as a merge conflict leaves it. */
function noJsonExitOf(committed: Committed): Exit | undefined {
  if (committed.kind !== 'no-json') {
    return undefined;
  }
  const { reason } = committed;
  return toolingError(`${snapshotFile} is no JSON (${reason}): run cf-loom generate`);
}

/**
 * The stop of a command that works from the committed Snapshot when it is no JSON, or is not
 * what `generate` would write, so the command acts on the file that was reviewed.
 */
export function committedStopOf(built: BuiltProject): Exit | undefined {
  const noJson = noJsonExitOf(built.committed);
  if (noJson !== undefined) {
    return noJson;
  }
  switch (committedComparisonOf(built)) {
    case 'same':
      return undefined;
    case 'crlf':
      return checkFailed([crlfLineOf(snapshotFile)]);
    case 'different':
      return checkFailed([`${snapshotFile} is missing or out of date: run cf-loom generate`]);
  }
}

/** The line for a generated file that differs from what `generate` writes only by CRLF line endings, which Git adds on a checkout. */
export function crlfLineOf(path: string): string {
  return `${path} has CRLF line endings: set eol=lf in .gitattributes`;
}
