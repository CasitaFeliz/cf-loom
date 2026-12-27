import type { Built } from '../building/index.ts';
import { failed } from '../child-process/index.ts';
import type { InstalledPackage } from '../loading/index.ts';
import { ranInOwnProcess } from '../own-process/index.ts';
import type { BuiltProject } from '../project/index.ts';
import { builtEntryProcessPath, staleLineOf } from './built-entry-process.ts';

/** The folder the CLI started in, a Definitions Package staged as an installed one, and the declared Snapshot its built entry must have. */
export type EntryToCheck = {
  readonly directory: string;
  readonly staged: InstalledPackage;
  readonly declared: Pick<BuiltProject, 'bytes'>;
};

/**
 * Imports a staged Definitions Package as a Service that installed it imports it, in a process of
 * its own that starts where and as the CLI did, and requires the Snapshot its built entry declares
 * to be the committed one, so a build that is stale, or that no Service could import, is never
 * published.
 */
export async function checkedEntryOf({
  directory,
  staged,
  declared,
}: EntryToCheck): Promise<Built> {
  const { staging, folder, packageName } = staged;
  const ran = await ranInOwnProcess(
    { path: builtEntryProcessPath, args: [staging, folder, packageName], cwd: directory },
    () => undefined,
  );
  if (ran.kind === 'stopped') {
    return failed(ran.line);
  }
  const { status, stdout, stderr } = ran.end;
  if (status !== 0) {
    return failed(stderr.toString());
  }
  return stdout.equals(declared.bytes) ? { kind: 'built' } : failed(staleLineOf(packageName));
}
