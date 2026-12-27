import { deserialize } from 'node:v8';
import {
  calledOf,
  crashedLineOf,
  type Exit,
  type Finding,
  type Output,
  type Parsed,
  printedExitOf,
  reportedExitOf,
  textOf,
  toolingError,
} from '../commands/index.ts';
import type { End } from '../own-process/index.ts';

/** The end of an Exit as the CLI prints it. */
export function endFrameOf(exit: Exit): End {
  const stdout = Buffer.from(textOf(exit.stdout));
  const stderr = Buffer.from(textOf(exit.stderr));
  return { kind: 'end', status: exit.status, stdout, stderr };
}

/** The end the CLI's process writes for a run that ended before the command did, which the line says, joined with the findings it kept. */
export function stoppedEndOf(args: readonly string[], found: readonly Buffer[], line: string): End {
  return joinedEndOf(args, found, toolingError(line));
}

/** The end the CLI's process writes for a throw of its own, joined with the findings it kept. */
export function crashedEndOf(
  args: readonly string[],
  found: readonly Buffer[],
  thrown: unknown,
): End {
  return joinedEndOf(args, found, toolingError(crashedLineOf(thrown)));
}

function joinedEndOf(args: readonly string[], found: readonly Buffer[], exit: Exit): End {
  const findings = found.map((bytes): Finding => deserialize(bytes));
  const output = outputAskedBy(calledOf(args));
  return endFrameOf(printedExitOf(reportedExitOf(findings, exit), output));
}

function outputAskedBy(parsed: Parsed): Output {
  return parsed.kind === 'usage' ? parsed.output : parsed.called.output;
}
