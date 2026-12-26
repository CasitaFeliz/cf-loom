import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { aContractProject, aProject, cfLoom, removeProjects } from '../../test/cli-project.ts';
import {
  aRootLocking,
  bothPackages,
  lockedFromDefs,
  originsOf,
  type ProjectFiles,
} from '../../test/declaring-packages.ts';
import { everyDrawn, randomContract } from '../../test/random-projects.ts';

afterEach(removeProjects);

const { 'cf-loom.config.ts': config = '' } = aContractProject([]);

/** Every file `generate` wrote under the project, by path. */
function writtenIn(project: string): ProjectFiles {
  const paths = readdirSync(join(project, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.generated.ts') || path.endsWith('.handler.ts'))
    .map((path) => join('src', path));
  const all = ['contract.snapshot.json', ...paths.sort()];
  return Object.fromEntries(all.map((path) => [path, readFileSync(join(project, path), 'utf8')]));
}

describe('cf-loom generate: what the project’s other code loads', () => {
  test('the Root is the first of the project’s files to run', () => {
    const logging = (name: string) =>
      `(await import('node:fs')).appendFileSync('ran.log', '${name}\\n');\n`;
    const files = aContractProject(["import { defineService } from '@cf-loom/contract';"]);
    const project = aProject({
      ...files,
      'cf-loom.config.ts': `${logging('configuration')}${config}`,
      'src/contract/index.ts': `${logging('Root')}${files['src/contract/index.ts']}export const service = defineService({ name: 'orders-service', groups: [] });\n`,
      'src/contract/unlisted.ts': logging('unlisted'),
    });

    const ran = cfLoom(project, 'generate');

    expect(ran).toMatchObject({ status: 0, stderr: '' });
    const [first, ...others] = readFileSync(join(project, 'ran.log'), 'utf8').trim().split('\n');
    expect(first).toBe('Root');
    expect(others).toContain('configuration');
  });

  test.for(
    (['module', 'commonjs'] as const).flatMap((type) =>
      ['@org/re', './src/contract/index.ts', './src/contract/rejections.ts'].map(
        (specifier) => [type, specifier] as const,
      ),
    ),
  )(
    'a %s package’s Rejection keeps its origin when the configuration imports %s',
    ([type, specifier]) => {
      const project = aProject({
        ...aContractProject(aRootLocking("import { locked } from './rejections.ts';")),
        'src/contract/rejections.ts': "export { locked } from '@org/re';\n",
        'cf-loom.config.ts': `import '${specifier}';\n${config}`,
        ...bothPackages(type),
      });

      const ran = cfLoom(project, 'generate');

      expect(ran).toMatchObject({ status: 0, stderr: '' });
      expect(originsOf(project)).toEqual(lockedFromDefs);
    },
  );

  test.for([0, 1, 2])(
    'random packages: what generate writes is the same whatever else loads them (seed %i)',
    (seed) => {
      const { quiet, busy, origins, drawn } = randomContract(seed, config);
      const quietProject = aProject(quiet);
      const busyProject = aProject(busy);

      const ranQuiet = cfLoom(quietProject, 'generate');
      const ranBusy = cfLoom(busyProject, 'generate');

      expect(ranQuiet).toMatchObject({ status: 0, stderr: '' });
      expect(ranBusy).toEqual(ranQuiet);
      expect(originsOf(quietProject)).toEqual(origins);
      expect(writtenIn(busyProject)).toEqual(writtenIn(quietProject));
      expect([...drawn].sort()).toEqual(everyDrawn);
    },
  );
});
