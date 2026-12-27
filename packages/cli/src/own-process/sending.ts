import { Socket } from 'node:net';
import { bytesOf, type End, type FoundFrame, type Frame } from './frames.ts';

/**
 * Does the work of a process of its own, sending what it finds, then its end, to the process that
 * started it on fd 3; this process ends once its end is written, whatever the project's code keeps
 * alive, or once the one that started it has ended.
 */
export async function sentToStarter(
  work: (send: (frame: FoundFrame) => void) => Promise<End>,
): Promise<void> {
  const channel = channelToStarter();
  send(channel, await work((frame) => send(channel, frame)));
  channel.end(() => process.exit());
}

/** Fd 3, which keeps nothing alive, and whose end, the process that started this one gone, ends this one. */
function channelToStarter(): Socket {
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
