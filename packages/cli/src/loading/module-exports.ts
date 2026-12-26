import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

/** A name a module exports and its value, as a pair, since a promise calls the `then` of an object that has one. */
type NamedValue = readonly [name: string, value: unknown];

/**
 * What the module at a URL exports, read without running it: Node links it, and a module that runs
 * before it throws. A name with no value yet, as a `const` of code that never ran, is left out.
 */
export async function exportedValuesOf(url: string): Promise<readonly NamedValue[]> {
  const reading = `cf-loom-reading:${url}`;
  const hooks = registerReadingOf(url, reading);
  try {
    await import(reading);
  } catch (e) {
    if (e instanceof Error && 'linked' in e) {
      return valuesOf(e.linked, requiredExportsOf(url));
    }
  } finally {
    hooks.deregister();
  }
  return [];
}

/**
 * Gives Node the two modules that read the one at a URL: the reading module, which imports it
 * after the stopping module, which runs first and throws the module as Node linked it.
 */
function registerReadingOf(url: string, reading: string) {
  const stopping = `cf-loom-stopping:${url}`;
  const [readingText, stoppingText, urlText] = [reading, stopping, url].map((text) =>
    JSON.stringify(text),
  );
  const throwing = "throw Object.assign(new Error('Read, never run'), { linked });";
  const sources = new Map([
    [reading, `import ${stoppingText}; export * as linked from ${urlText};`],
    [stopping, `import { linked } from ${readingText}; ${throwing}`],
  ]);
  return registerHooks({
    resolve: (specifier, context, nextResolve) =>
      sources.has(specifier)
        ? { url: specifier, format: 'module', shortCircuit: true }
        : nextResolve(specifier, context),
    load: (loading, context, nextLoad) => {
      const source = sources.get(loading);
      return source === undefined
        ? nextLoad(loading, context)
        : { source, format: 'module', shortCircuit: true };
    },
  });
}

/** Each name of a linked module that has a value there, or in what `require` ran of the same file. */
function valuesOf(linked: unknown, required: unknown): readonly NamedValue[] {
  return Object.getOwnPropertyNames(linked)
    .map((name): NamedValue => [name, valueAt(linked, name) ?? requiredValueOf(required, name)])
    .filter(([, value]) => value !== undefined);
}

/** The `module.exports` of a CommonJS file `require` ran, whose values the module Node links has not. */
function requiredExportsOf(url: string): unknown {
  const required = createRequire(import.meta.url).cache[fileURLToPath(url)];
  return required?.loaded === true ? required.exports : undefined;
}

/** What `import` gives a name of a CommonJS file. */
function requiredValueOf(required: unknown, name: string): unknown {
  return name === 'default' ? required : valueAt(required, name);
}

/** What an object holds at a name; nothing where reading it throws, as a name with no value yet does. */
function valueAt(holder: unknown, name: string): unknown {
  try {
    return Object(holder)[name];
  } catch {
    return undefined;
  }
}
