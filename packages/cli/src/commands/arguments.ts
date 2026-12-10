import { parseArgs } from 'node:util';
import type { Exit } from './exit.ts';
import type { Output } from './output.ts';
import type { Called } from './run-command.ts';
import { usageError } from './usage.ts';

const optionTypes = {
  out: { type: 'string' },
  prefix: { type: 'string' },
  broker: { type: 'string' },
  against: { type: 'string' },
  json: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  force: { type: 'boolean' },
  prerelease: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
} as const;
const knownOptions = Object.keys(optionTypes);
const flags = Object.entries(optionTypes)
  .filter(([, { type }]) => type === 'boolean')
  .map(([name]) => name);

/** The usage line of a string option given no value, an empty one, or another option as its value. */
const valueLines: Readonly<Record<string, string>> = {
  out: '--out takes a folder',
  against: '--against takes a version or a dist-tag',
};

/** The command the arguments name, or the usage error they are, with how it is printed. */
export type Parsed =
  | { readonly kind: 'called'; readonly called: Called }
  | { readonly kind: 'usage'; readonly exit: Exit; readonly output: Output };

type ParsedArgs = ReturnType<typeof parsedOf>;

function parsedOf(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: false,
    tokens: true,
    options: optionTypes,
  });
}

/** Reads the arguments; `--out <dir>`, `--prefix <p>`, `--broker <name>`, `--against <version|dist-tag>`, `--json`, `--dry-run`, `--force`, `--prerelease`, `--help` and `--version` are the options, any other a usage error. */
export function calledOf(args: readonly string[]): Parsed {
  const parsed = parsedOf(args);
  const { positionals, values } = parsed;
  const { out, prefix, broker, against, force, prerelease, help, version } = values;
  const dryRun = values['dry-run'] === true;
  const output = outputOf(parsed);
  const broken = optionProblemIn(parsed);
  if (broken !== undefined) {
    return { kind: 'usage', exit: usageError(broken), output };
  }
  const flagged = { force: force === true, prerelease: prerelease === true, dryRun };
  const options = { positionals, output, ...flagged };
  const called: Called = {
    ...options,
    help: help === true,
    version: version === true,
    ...(typeof out === 'string' ? { out } : {}),
    ...(prefix === undefined ? {} : { prefix: typeof prefix === 'string' ? prefix : '' }),
    ...(broker === undefined ? {} : { broker: typeof broker === 'string' ? broker : '' }),
    ...(typeof against === 'string' ? { against } : {}),
  };
  return { kind: 'called', called };
}

/** How the arguments ask the command to print: as JSON when `--json` is among them, however it is written. */
function outputOf({ tokens }: ParsedArgs): Output {
  const asked = tokens.some((token) => token.kind === 'option' && token.name === 'json');
  return asked ? 'json' : 'lines';
}

/** What is wrong with the options given, in one line, if anything is. */
function optionProblemIn({ tokens }: ParsedArgs): string | undefined {
  const unknown = tokens.find(
    (token) => token.kind === 'option' && !knownOptions.includes(token.name),
  );
  if (unknown !== undefined && unknown.kind === 'option') {
    return `Unknown option: ${unknown.rawName}`;
  }
  const lacking = tokens.find(isLackingItsValue);
  if (lacking?.kind === 'option') {
    return valueLines[lacking.name];
  }
  const valued = tokens.find(
    (token) => token.kind === 'option' && flags.includes(token.name) && token.value !== undefined,
  );
  return valued?.kind === 'option' ? `--${valued.name} takes no value` : undefined;
}

/** Whether a token is an option that takes a value and was given none, an empty one, or another option as it. */
function isLackingItsValue(token: ParsedArgs['tokens'][number]): boolean {
  if (token.kind !== 'option' || valueLines[token.name] === undefined) {
    return false;
  }
  const { value, inlineValue } = token;
  return value === undefined || value === '' || (inlineValue === false && value.startsWith('-'));
}
