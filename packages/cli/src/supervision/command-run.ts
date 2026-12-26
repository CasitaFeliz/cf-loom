import { serialize } from 'node:v8';
import {
  calledOf,
  crashedLineOf,
  type Exit,
  type Finding,
  printedExitOf,
  reportedExitOf,
  runCommand,
  textOf,
  toolingError,
} from '../commands/index.ts';
import { type FoundFrame, sentToStarter } from '../own-process/index.ts';
import { endFrameOf } from './ending.ts';

/** Runs the command the arguments name, sending what it finds, then its end, to the CLI's process. */
export async function runSendingFrames(args: readonly string[]): Promise<void> {
  await sentToStarter(async (send) => endFrameOf(await exitOf(args, send)));
}

/** Runs the command the arguments name; a throw is a bug, and ends as a tooling error. */
async function exitOf(
  args: readonly string[],
  sendFound: (frame: FoundFrame) => void,
): Promise<Exit> {
  const read = calledOf(args);
  if (read.kind === 'usage') {
    return printedExitOf(read.exit, read.output);
  }
  const { called } = read;
  const findings: Finding[] = [];
  const report = (finding: Finding) => {
    findings.push(finding);
    const text = called.output === 'lines' ? textOf(finding.lines ?? []) : '';
    sendFound({ kind: 'finding', text: Buffer.from(text), finding: serialize(finding) });
  };
  const printedOf = (exit: Exit) => printedExitOf(reportedExitOf(findings, exit), called.output);
  try {
    const run = { cwd: process.cwd(), env: process.env, report };
    return printedOf(await runCommand(called, run));
  } catch (e) {
    return printedOf(toolingError(crashedLineOf(e)));
  }
}
