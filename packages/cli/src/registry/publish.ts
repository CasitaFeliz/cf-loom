import { ownOf } from '@cf-loom/contract/internal';
import { type Failed, failed } from '../child-process/index.ts';
import type { DistTag } from '../versioning/index.ts';
import { sha512DigestsOf, sha512Of } from './integrity.ts';
import {
  jsonFromNpm,
  type NpmPlace,
  type PrintedObject,
  packedReport,
  publishedIntegrity,
} from './npm.ts';
import { packedTarballOf, publishedSnapshotIn } from './published-tarball.ts';
import type { ExpectedSnapshot } from './versions.ts';

/** A staged folder to pack, the folder its tarball goes in, and the Snapshot the tarball must hold. */
export type Packing = {
  readonly folder: string;
  readonly into: string;
  readonly expected: ExpectedSnapshot;
};

/** A staged folder to publish as a package's version, called by its spec, the dist-tag it takes, and the sha512 digest (base64) of the tarball cf-loom packed from it and read. */
export type Publishing = {
  readonly folder: string;
  readonly spec: string;
  readonly tag: DistTag;
  readonly digest: string;
};

/** How a publish of a folder ended: put with the bytes read, put with bytes it did not read and the line that says so, or why npm put nothing. */
export type FolderPublished =
  | { readonly kind: 'published' }
  | { readonly kind: 'published-unread'; readonly message: string }
  | Failed;

/**
 * Packs a staged folder into a tarball outside it and reads it as `check` will read the version
 * from the registry, so that a package `check` cannot read is never published; gives the sha512
 * digest of the bytes it read.
 */
export async function packedForPublish(
  npm: NpmPlace,
  { folder, into, expected }: Packing,
): Promise<{ readonly kind: 'packed'; readonly digest: string } | Failed> {
  const packed = await packedTarballOf(npm, { spec: expected.spec, given: [folder] }, into);
  if (packed.kind === 'failed') {
    return packed;
  }
  const read = publishedSnapshotIn(packed.bytes, expected);
  return read.kind === 'failed' ? read : { kind: 'packed', digest: sha512Of(packed.bytes) };
}

/**
 * Publishes a staged folder through the organization's npm, in the project's directory, with no
 * lifecycle script and never naming a registry, and requires the integrity npm prints for what it
 * put to hold the digest read from cf-loom's own pack of that folder, whose tarball lies outside
 * the folder. npm reads a folder as the package being published, so its `allow-file` and
 * `allow-directory` settings do not refuse it.
 */
export async function publishFolder(
  npm: NpmPlace,
  publishing: Publishing,
): Promise<FolderPublished> {
  const { folder, spec, tag } = publishing;
  const label = `npm publish ${spec}`;
  const args = ['publish', folder, '--tag', tag, '--ignore-scripts'];
  const run = await jsonFromNpm(npm, { label, args }, publishedIntegrity);
  switch (run.kind) {
    case 'json':
      return publishedWith(publishing, sha512DigestsOf(run.value));
    case 'refused':
      return failed(run.message);
    case 'failed':
      return run;
  }
}

function publishedWith(publishing: Publishing, digests: readonly string[]): FolderPublished {
  return digests.includes(publishing.digest)
    ? { kind: 'published' }
    : { kind: 'published-unread', message: unreadBytesLineOf(publishing, digests) };
}

/** The line of a publish whose integrity lists no sha512 digest equal to the one read, naming npm's first, never the integrity as printed. */
function unreadBytesLineOf({ spec, digest }: Publishing, digests: readonly string[]): string {
  const [first] = digests;
  const put = first === undefined ? 'no sha512 integrity' : `the integrity sha512-${first}`;
  const read = `sha512-${digest} of the tarball publish read`;
  return `npm publish ${spec} printed ${put}, not ${read}: ${spec} is published with bytes cf-loom did not read`;
}

/**
 * The paths `npm pack --dry-run` lists for the project's own package, with no lifecycle script:
 * npm is given the project's directory, which it packs alone whatever its workspace settings.
 */
export async function packedPathsOf(
  npm: NpmPlace,
): Promise<{ readonly kind: 'paths'; readonly paths: readonly string[] } | Failed> {
  const label = 'npm pack --dry-run';
  const args = ['pack', npm.directory, '--dry-run', '--ignore-scripts'];
  const run = await jsonFromNpm(npm, { label, args }, packedReport);
  switch (run.kind) {
    case 'json':
      return pathsFrom(label, run.value);
    case 'refused':
      return failed(run.message);
    case 'failed':
      return run;
  }
}

function pathsFrom(
  label: string,
  packed: PrintedObject,
): { readonly kind: 'paths'; readonly paths: readonly string[] } | Failed {
  const files = ownOf(packed, 'files');
  const paths = Array.isArray(files) ? files.map((file) => ownOf(file, 'path')) : [];
  if (paths.length === 0 || !paths.every(isPath)) {
    return failed(`${label} listed no files`);
  }
  return { kind: 'paths', paths };
}

function isPath(path: unknown): path is string {
  return typeof path === 'string' && path !== '';
}
