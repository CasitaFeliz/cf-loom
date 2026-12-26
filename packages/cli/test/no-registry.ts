import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { isNpmConfiguration, noRegistry, npmSettingsIn } from './npm-environment.ts';

/**
 * Every test of this package runs the CLI with the environment it inherits from here: the npm
 * of `anNpmEnvironment`, with none of its developer's configuration, that is offline and whose
 * registry is `noRegistry`. So no test can reach a real registry or use a login, whichever
 * helper starts the CLI; a test that needs a registry gives the CLI the lab's environment, whose
 * npm falls back on `noRegistry` for every package its configs give no registry.
 */
const folder = mkdtempSync(join(tmpdir(), 'cf-loom-no-registry-'));

for (const name of Object.keys(process.env)) {
  if (isNpmConfiguration(name)) {
    delete process.env[name];
  }
}
const settings = [
  ...npmSettingsIn(folder, {}),
  ['npm_config_registry', `${noRegistry.url}/`],
  ['npm_config_offline', 'true'],
];
for (const [name, value] of settings) {
  process.env[name] = value;
}

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
