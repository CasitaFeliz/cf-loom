import { afterEach, describe, expect } from 'vitest';
import { cfLoomWith } from '../test/cf-loom-run.ts';
import {
  aDefinitionsPackage,
  aGeneratedProject,
  anApplication,
  removeProjects,
} from '../test/cli-project.ts';
import { loginTo } from '../test/npm-environment.ts';
import { test } from '../test/npm-lab.ts';
import { anNpmRecording } from '../test/npm-recording.ts';
import { ordersPackage } from '../test/published-snapshot.ts';

afterEach(removeProjects);

const definitionsPackage = '@org/definitions';

/** `aDefinitionsPackage` as its author left it once built, so `publish` can put it. */
const aBuiltDefinitionsPackage = {
  ...aDefinitionsPackage,
  'package.json': JSON.stringify({
    name: definitionsPackage,
    version: '0.0.0',
    type: 'module',
    exports: './dist/index.js',
    files: ['dist'],
  }),
  'dist/index.js': aDefinitionsPackage['src/definitions/index.ts']!,
  'dist/index.d.ts': 'export {};\n',
};

describe('check and publish, and npm settings that say what may be installed', () => {
  test.for(['allow-remote=none', 'allow-remote=root', 'min-release-age=7'])(
    'under %s in the project .npmrc, check and a second publish read the version just published',
    async (setting, { lab }) => {
      const project = aGeneratedProject({ ...anApplication, '.npmrc': `${setting}\n` });
      const registry = await lab.aRegistry();
      const env = lab.anNpmEnvironment({ userConfig: loginTo(registry) });
      await cfLoomWith(project, env, 'publish');

      const checked = await cfLoomWith(project, env, 'check');
      const second = await cfLoomWith(project, env, 'publish', '--force');

      expect(checked).toMatchObject({ status: 0, stderr: '' });
      expect(checked.stdout).toContain(`Checked against ${ordersPackage}@1.0.0`);
      expect(second).toMatchObject({ status: 0, stderr: '' });
      expect(registry.published.map(({ version }) => version)).toEqual(['1.0.0', '1.0.1']);
    },
  );

  test.for([
    { root: 'an Application', files: anApplication, name: ordersPackage, listsItsFiles: false },
    {
      root: 'a Definitions Package',
      files: aBuiltDefinitionsPackage,
      name: definitionsPackage,
      listsItsFiles: true,
    },
  ])(
    'publishing $root, only the call that downloads a published version sets those settings aside',
    async ({ files, name, listsItsFiles }, { lab }) => {
      const project = aGeneratedProject(files);
      const registry = await lab.aRegistry();
      const { path, env: logging, calls } = anNpmRecording(lab.aFolder());
      const env = { ...lab.anNpmEnvironment({ userConfig: loginTo(registry), path }), ...logging };

      await cfLoomWith(project, env, 'publish');
      await cfLoomWith(project, env, 'check', '--against', 'latest');

      const made = calls().map(({ args }) => args);
      const limits = /^--(?:allow-|before|min-release-age)/;
      const settingAside = made.filter((args) => args.some((arg) => limits.test(arg)));
      expect(new Set(made.map(([command]) => command))).toEqual(
        new Set(['view', 'whoami', 'pack', 'publish']),
      );
      expect(made.some((args) => args.includes('--dry-run'))).toBe(listsItsFiles);
      expect(settingAside.map((args) => args.slice(0, 4))).toEqual([
        ['pack', `${name}@1.0.0`, '--allow-remote=all', '--min-release-age=-36500'],
      ]);
    },
  );
});
