import { deserialize } from 'node:v8';
import type { SpawnedEnded } from '../child-process/index.ts';
import {
  calledOf,
  crashedExitOf,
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
import { commandProcessLabel } from './label.ts';

/** The frame that ends a run: its status and the text of each stream. */
export type End = Extract<Frame, { kind: 'end' }>;

/** The end of an Exit as the CLI prints it. */
export function endFrameOf(exit: Exit): End {
  const stdout = Buffer.from(textOf(exit.stdout));
  const stderr = Buffer.from(textOf(exit.stderr));
  return { kind: 'end', status: exit.status, stdout, stderr };
}

/** The end the CLI's process writes for a run that ended before the command did, joined with the findings it kept. */
export function endedEndOf(
  args: readonly string[],
  found: readonly Buffer[],
  ended: SpawnedEnded,
): End {
  return joinedEndOf(args, found, endedExitOf(ended, commandProcessLabel));
}

/** The end the CLI's process writes for a throw of its own, joined with the findings it kept. */
export function crashedEndOf(
  args: readonly string[],
  found: readonly Buffer[],
  thrown: unknown,
): End {
  return joinedEndOf(args, found, crashedExitOf(thrown));
}

function joinedEndOf(args: readonly string[], found: readonly Buffer[], exit: Exit): End {
  const findings = found.map((bytes): Finding => deserialize(bytes));
  const output = outputAskedBy(calledOf(args));
  return endFrameOf(printedExitOf(reportedExitOf(findings, exit), output));
}

function outputAskedBy(parsed: Parsed): Output {
  return parsed.kind === 'usage' ? parsed.output : parsed.called.output;
}
