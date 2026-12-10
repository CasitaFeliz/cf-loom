import { deserialize } from 'node:v8';
import {
  calledOf,
  crashedExitOf,
  type Ended,
  type Exit,
  endedExitOf,
  type Finding,
  type Output,
  type Parsed,
  printedExitOf,
  reportedExitOf,
  textOf,
} from '../commands/index.ts';
import type { Frame } from './frames.ts';

/** The frame that ends a run: its status and the text of each stream. */
export type End = Extract<Frame, { kind: 'end' }>;

/** The end of an Exit as the CLI prints it. */
export function endFrameOf(exit: Exit): End {
  const stdout = Buffer.from(textOf(exit.stdout));
  const stderr = Buffer.from(textOf(exit.stderr));
  return { kind: 'end', status: exit.status, stdout, stderr };
}

/** The end the CLI's process writes for a run that ended before the command did, joined with the Findings it kept. */
export function endedEndOf(args: readonly string[], found: readonly Buffer[], ended: Ended): End {
  return joinedEndOf(args, found, endedExitOf(ended));
}

/** The end the CLI's process writes for a throw of its own, joined with the Findings it kept. */
export function crashedEndOf(
  args: readonly string[],
  found: readonly Buffer[],
  thrown: unknown,
): End {
  return joinedEndOf(args, found, crashedExitOf(thrown));
}

function joinedEndOf(args: readonly string[], found: readonly Buffer[], exit: Exit): End {
  const findings = found.map((bytes): Finding => deserialize(bytes));
  const output = outputOf(calledOf(args));
  return endFrameOf(printedExitOf(reportedExitOf(findings, exit), output));
}

function outputOf(parsed: Parsed): Output {
  return parsed.kind === 'usage' ? parsed.output : parsed.called.output;
}
