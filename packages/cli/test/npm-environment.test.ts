import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe } from 'vitest';
import type { NpmPlace } from '../src/internal/index.ts';
import type { Address } from './fake-registry.ts';
import { defaultLoginTo, loginTo, noRegistry, type PlaceOptions } from './npm-environment.ts';
import { type Lab, test } from './npm-lab.ts';

const run = promisify(execFile);

/** One name per way a config can name a registry for it, and one whose scope no config names. */
const packageNames = ['constructor', '@org/definitions', '@acme/x', '@other/x'];

const otherConfigs = ['none', 'login', 'default login'] as const;
const userConfigs = [...otherConfigs, 'login and @acme'] as const;

type Config = (typeof userConfigs)[number];

type Configs = {
  readonly userConfig: Config;
  readonly globalConfig: Config;
  readonly projectConfig: Config;
};

type Environment = {
  readonly title: string;
  readonly configs: Configs;
  readonly placeIn: (lab: Lab, options: PlaceOptions) => NpmPlace;
};

const unconfigured: Configs = { userConfig: 'none', globalConfig: 'none', projectConfig: 'none' };

const environments: readonly Environment[] = [
  ...userConfigs.flatMap((userConfig) =>
    otherConfigs.map((globalConfig) => ({
      title: `the lab's, user config ${userConfig}, global config ${globalConfig}`,
      configs: { ...unconfigured, userConfig, globalConfig },
      placeIn: (lab: Lab, options: PlaceOptions) => ({
        directory: lab.aFolder(),
        env: lab.anNpmEnvironment(options),
      }),
    })),
  ),
  ...userConfigs.flatMap((userConfig) =>
    otherConfigs.map((projectConfig) => ({
      title: `a lab place's, user config ${userConfig}, project config ${projectConfig}`,
      configs: { ...unconfigured, userConfig, projectConfig },
      placeIn: (lab: Lab, options: PlaceOptions) => lab.aPlace(options),
    })),
  ),
  {
    title: 'the process environment of a test',
    configs: unconfigured,
    placeIn: (lab) => ({ directory: lab.aFolder(), env: process.env }),
  },
];

function textOf(config: Config, registry: Address): string {
  switch (config) {
    case 'none':
      return '';
    case 'login':
      return loginTo(registry);
    case 'default login':
      return defaultLoginTo(registry);
    case 'login and @acme':
      return `${loginTo(registry)}@acme:registry=${registry.url}/\n`;
  }
}

function optionsOf(configs: Configs, registry: Address): PlaceOptions {
  const { userConfig, globalConfig, projectConfig } = configs;
  return {
    ...(userConfig !== 'none' && { userConfig: textOf(userConfig, registry) }),
    ...(globalConfig !== 'none' && { globalConfig: textOf(globalConfig, registry) }),
    ...(projectConfig !== 'none' && { projectConfig: textOf(projectConfig, registry) }),
  };
}

/** Whether a line of a config gives the package a registry, as its scope's or as the default. */
function isRegistryNamed(name: string, configs: Configs, registry: Address): boolean {
  const scope = name.startsWith('@') ? name.slice(0, name.indexOf('/')) : undefined;
  const lines = Object.values(configs).flatMap((config) => textOf(config, registry).split('\n'));
  return lines.some(
    (line) => line.startsWith('registry=') || line.startsWith(`${scope}:registry=`),
  );
}

/** The host npm says it would fetch the package's versions from, which offline it only names. */
async function hostAskedFor(name: string, { directory, env }: NpmPlace): Promise<string> {
  // biome-ignore lint/style/useNamingConvention: the name of an environment variable
  const offline = { ...env, npm_config_offline: 'true' };
  const viewed = run('npm', ['view', name, 'versions', '--json'], { cwd: directory, env: offline });
  const { stdout } = await viewed.catch((failure: { readonly stdout: string }) => failure);
  const { error } = JSON.parse(stdout) as { readonly error: { readonly summary: string } };
  const [, url = ''] = /request to (\S+) failed/.exec(error.summary) ?? [];
  return new URL(url).host;
}

describe.concurrent('the npm of a test', () => {
  test.for(environments)(
    'reaches the registry its configs name, or else the no-registry address: $title',
    async ({ configs, placeIn }, { lab, expect }) => {
      const fake = await lab.aRegistry();
      const place = placeIn(lab, optionsOf(configs, fake));

      const asked = await Promise.all(
        packageNames.map(async (name) => [name, await hostAskedFor(name, place)]),
      );

      const named = packageNames.map((name) => [
        name,
        isRegistryNamed(name, configs, fake) ? fake.host : noRegistry.host,
      ]);
      expect(Object.fromEntries(asked)).toEqual(Object.fromEntries(named));
    },
  );

  test('is expected at both a named registry and the no-registry address', ({ expect }) => {
    const registry = { url: 'http://fake.invalid', host: 'fake.invalid' };

    const expected = environments.flatMap(({ configs }) =>
      packageNames.map((name) => isRegistryNamed(name, configs, registry)),
    );

    expect(new Set(expected)).toEqual(new Set([true, false]));
  });
});
