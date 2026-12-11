import { Socket } from 'node:net';
import { serialize } from 'node:v8';
import {
  calledOf,
  crashedExitOf,
  type Exit,
  type Finding,
  printedExitOf,
  reportedExitOf,
  runCommand,
  textOf,
} from '../commands/index.ts';
import { endFrameOf } from './ending.ts';
import { bytesOf, type Frame } from './frames.ts';

/**
 * Runs the command the arguments name, sending what it finds, then its end, to the CLI's process
 * on fd 3; the process ends once its end is written, whatever the project's code keeps alive, or
 * once the CLI's process has ended.
 */
export async function runSendingFrames(args: readonly string[]): Promise<void> {
  const channel = channelToTheCli();
  const exit = await exitOf(args, (frame) => send(channel, frame));
  send(channel, endFrameOf(exit));
  channel.end(() => process.exit());
}

/** Fd 3, which keeps nothing alive, and whose end, the CLI's process gone, ends this one. */
function channelToTheCli(): Socket {
  const channel = new Socket({ fd: 3, readable: true, writable: true });
  channel.on('end', () => process.exit());
  channel.on('error', () => process.exit());
  channel.resume();
  channel.unref();
  return channel;
}

function send(channel: Socket, frame: Frame): void {
  for (const part of bytesOf(frame)) {
    channel.write(part);
  }
}

/** Runs the command the arguments name; a throw is a bug, and ends as a tooling error. */
async function exitOf(args: readonly string[], sendFrame: (frame: Frame) => void): Promise<Exit> {
  const read = calledOf(args);
  if (read.kind === 'usage') {
    return printedExitOf(read.exit, read.output);
  }
  const { called } = read;
  const findings: Finding[] = [];
  const report = (finding: Finding) => {
    findings.push(finding);
    const text = called.output === 'lines' ? textOf(finding.lines ?? []) : '';
    sendFrame({ kind: 'finding', text: Buffer.from(text), finding: serialize(finding) });
  };
  const printedOf = (exit: Exit) => printedExitOf(reportedExitOf(findings, exit), called.output);
  try {
    const run = { cwd: process.cwd(), env: process.env, report };
    return printedOf(await runCommand(called, run));
  } catch (e) {
    return printedOf(crashedExitOf(e));
  }
}
