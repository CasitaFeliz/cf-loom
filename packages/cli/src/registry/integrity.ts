import { createHash } from 'node:crypto';

const sha512 = /^sha512-([A-Za-z0-9+/]{86}==)(?:\?\S*)?$/;

/** The sha512 digest (base64) of a tarball's bytes, as an integrity string carries it. */
export function sha512Of(bytes: Buffer): string {
  return createHash('sha512').update(bytes).digest('base64');
}

/** The sha512 digests (base64) an integrity string lists, each `sha512-<86 base64 characters>==` with optional `?options`; none for anything else. */
export function sha512DigestsOf(integrity: unknown): readonly string[] {
  const hashes = typeof integrity === 'string' ? integrity.split(/\s+/) : [];
  return hashes.map(digestOf).filter(isDigest);
}

function digestOf(hash: string): string | undefined {
  return sha512.exec(hash)?.[1];
}

function isDigest(digest: string | undefined): digest is string {
  return digest !== undefined;
}
