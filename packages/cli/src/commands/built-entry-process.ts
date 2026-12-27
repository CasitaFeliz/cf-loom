import { fileURLToPath } from 'node:url';
import { packageNamePartsOf } from '@cf-loom/contract/internal';
import { type InstalledPackage, installedRootOf } from '../loading/index.ts';
import { type End, sentToStarter } from '../own-process/index.ts';
import { declaredOf, declaredRootOf, snapshotFile } from '../project/index.ts';
import { crashedLineOf } from './exit.ts';

/** This file, the entry of the process that imports a staged Definitions Package, called with its staging folder, its folder and its name. */
export const builtEntryProcessPath = fileURLToPath(import.meta.url);

if (process.argv[1] === builtEntryProcessPath) {
  const [, , staging = '', folder = '', packageName = ''] = process.argv;
  await sentToStarter(() => entryEndOf({ staging, folder, packageName }));
}

/** The end of that process: status 0 and the text of the Snapshot the entry declares, or 3 and the line that refuses it; a throw is a bug. */
async function entryEndOf(staged: InstalledPackage): Promise<End> {
  try {
    return await declaredEndOf(staged);
  } catch (e) {
    return refusedEndOf(crashedLineOf(e));
  }
}

/** Imports a staged Definitions Package as a Service that installed it imports it, and declares its Snapshot. */
async function declaredEndOf(staged: InstalledPackage): Promise<End> {
  const { staging: directory, packageName: name } = staged;
  const loaded = await installedRootOf(staged);
  if (loaded.kind === 'failed') {
    return refusedEndOf(notImportableLineOf(name, loaded.message));
  }
  const root = declaredRootOf(loaded, { directory, packageName: packageNamePartsOf(name) });
  if (root.kind === 'tooling') {
    return refusedEndOf(notImportableLineOf(name, root.message));
  }
  const entry = declaredOf(root.declared);
  switch (entry.kind) {
    case 'tooling':
      return refusedEndOf(notImportableLineOf(name, entry.message));
    case 'invalid':
      return refusedEndOf(staleLineOf(name));
    case 'declared':
      return { kind: 'end', status: 0, stdout: entry.bytes, stderr: Buffer.alloc(0) };
  }
}

function refusedEndOf(line: string): End {
  return { kind: 'end', status: 3, stdout: Buffer.alloc(0), stderr: Buffer.from(line) };
}

function notImportableLineOf(name: string, reason: string): string {
  return `${name} cannot be imported as installed: ${reason}: build, then publish`;
}

/** The line of a built entry that does not declare the committed Snapshot. */
export function staleLineOf(name: string): string {
  return `${name}'s built files are not what ${snapshotFile} describes: build, then publish`;
}
