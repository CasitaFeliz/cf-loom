import { realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { byCodePoint, type PackageIdentity } from '@cf-loom/contract/internal';
import { type Imported, importedSpecifierOf } from './imported.ts';
import { exportedValuesOf } from './module-exports.ts';
import {
  type PackageManifest,
  packageIdentityOf,
  packageRootManifestOf,
} from './package-manifest.ts';

/**
 * A module of another package that Node resolved while the Root was imported or its modules read,
 * and that has a value to read; one the Root only resolved never ran.
 */
export type ImportedPackage = {
  /** The file URL Node resolved it to; specifiers resolving to one URL are one module. */
  readonly url: string;
  /** The package's root package.json's path: two installed copies of one name are two packages. */
  readonly manifestPath: string;
  readonly identity: PackageIdentity;
  /**
   * The first, in code point order, of the specifiers that are no relative path the project's own
   * files import it by, which a Stub imports from; none when only other packages import it.
   */
  readonly specifier: string | undefined;
  /** The package.json paths of the packages whose files import it, `project` for the project's own. */
  readonly importedBy: readonly string[];
  readonly exports: Readonly<Record<string, unknown>>;
};

/** A Root file as Node imported it, with those modules, or why it could not be. */
export type ImportedRoot =
  | {
      readonly kind: 'imported';
      readonly exports: Readonly<Record<string, unknown>>;
      readonly imported: readonly ImportedPackage[];
    }
  | Extract<Imported, { readonly kind: 'failed' }>;

/** A specifier Node resolved to a file: the file that imports it and the file it resolved to. */
type Resolution = {
  readonly specifier: string;
  readonly parentUrl: string;
  readonly url: string;
};

/** What `importedBy` names the project's own files as. */
const projectImporter = 'project';

/** What a Root is imported from: a file URL, or a package name Node resolves as from the folder of `from`. */
export type ImportTarget = {
  readonly specifier: string;
  readonly from: string;
};

/**
 * Imports a Root while a resolve hook records every file Node resolves an import to, whichever
 * file imports it, so the packages are the ones Node chose, through a package name or the
 * package's own `imports` alike; the hook stays until those modules are read. The modules of the
 * package at `rootManifest` are the Root's own, not another package's.
 */
export async function importedRootOf(
  target: ImportTarget,
  rootManifest: string,
  directory: string,
): Promise<ImportedRoot> {
  const resolutions: Resolution[] = [];
  const from = pathToFileURL(target.from).href;
  let entered = false;
  const hooks = registerHooks({
    resolve: (specifier, context, nextResolve) => {
      const isEntry = !entered && specifier === target.specifier;
      entered = true;
      // biome-ignore lint/style/useNamingConvention: the name of the field of Node's resolve context
      const resolving = isEntry ? { ...context, parentURL: from } : context;
      const resolved = nextResolve(specifier, resolving);
      const { parentURL } = resolving;
      if (parentURL?.startsWith('file:') && resolved.url.startsWith('file:')) {
        resolutions.push({ specifier, parentUrl: parentURL, url: resolved.url });
      }
      return resolved;
    },
  });
  try {
    const root = await importedSpecifierOf(target.specifier, directory);
    if (root.kind === 'failed') {
      return root;
    }
    const imported = await importedPackagesOf(resolutions, { rootManifest, directory });
    return { kind: 'imported', exports: root.exports, imported };
  } finally {
    hooks.deregister();
  }
}

/** What a module exports, by name. */
type Exports = Readonly<Record<string, unknown>>;

/** The package.json of the package a module belongs to, by its URL. */
type RootOf = ReturnType<typeof rootManifestsOf>;

/** The resolutions that cross from one package to another, and what each module they name exports. */
type Crossing = {
  readonly resolutions: readonly Resolution[];
  readonly exportsByUrl: ReadonlyMap<string, Exports>;
};

/** Reads each module a resolution across packages names; the list grows while it is read, since reading a module links what it imports. */
async function crossingOf(resolutions: Resolution[], rootOf: RootOf): Promise<Crossing> {
  const crossing: Resolution[] = [];
  const exportsByUrl = new Map<string, Exports>();
  for (const resolution of resolutions) {
    const { parentUrl, url } = resolution;
    if (rootOf(parentUrl)?.path !== rootOf(url)?.path) {
      crossing.push(resolution);
      if (!exportsByUrl.has(url)) {
        exportsByUrl.set(url, Object.fromEntries(await exportedValuesOf(url)));
      }
    }
  }
  return { resolutions: crossing, exportsByUrl };
}

/** Every module of another package that was resolved and has a value to read, with who imports it and by which specifier. */
async function importedPackagesOf(
  resolutions: Resolution[],
  { rootManifest, directory }: { readonly rootManifest: string; readonly directory: string },
): Promise<readonly ImportedPackage[]> {
  const projectManifest = realpathSync(rootManifest);
  const rootOf = rootManifestsOf();
  const crossing = await crossingOf(resolutions, rootOf);
  const packages: ImportedPackage[] = [];
  for (const [url, exports] of [...crossing.exportsByUrl].sort(([a], [b]) => byCodePoint(a, b))) {
    const manifest = rootOf(url);
    const isRead = Object.keys(exports).length > 0;
    if (manifest !== undefined && manifest.path !== projectManifest && isRead) {
      const reaching = crossing.resolutions.filter((resolution) => resolution.url === url);
      const importers = reaching.map(({ parentUrl }) => rootOf(parentUrl)?.path);
      const fromProject = reaching.filter((_, index) => importers[index] === projectManifest);
      const named = fromProject.map((resolution) => resolution.specifier).filter(isNamed);
      const [specifier] = named.sort(byCodePoint);
      const importedBy = [...new Set(importers.filter(isText))]
        .map((path) => (path === projectManifest ? projectImporter : path))
        .sort(byCodePoint);
      const identity = packageIdentityOf(manifest, directory);
      packages.push({ url, manifestPath: manifest.path, identity, specifier, importedBy, exports });
    }
  }
  return packages;
}

/** The package.json of the package each module or importer belongs to, read once per file. */
function rootManifestsOf(): (url: string) => PackageManifest | undefined {
  const manifests = new Map<string, PackageManifest | undefined>();
  return (url) => {
    if (!manifests.has(url)) {
      manifests.set(url, packageRootManifestOf(fileURLToPath(url)));
    }
    return manifests.get(url);
  };
}

/** A specifier a Stub can import from too: a package name or one of the package's own `imports`, never a relative path. */
function isNamed(specifier: string): boolean {
  return !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.includes(':');
}

function isText(value: string | undefined): value is string {
  return value !== undefined;
}
