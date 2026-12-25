import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusalOf } from './git-stash.ts';

function bashCall(command: string): unknown {
  return JSON.parse(`{"tool_name":"Bash","tool_input":{"command":${JSON.stringify(command)}}}`);
}

function settings(): { readonly permissions: { readonly deny: readonly string[] } } {
  return JSON.parse(
    readFileSync(join(import.meta.dirname, '..', '.claude', 'settings.json'), 'utf8'),
  );
}

describe('the git stash hook', () => {
  it.each([
    'git -C /w stash pop',
    'git -C "/home/me/a folder" stash',
    'git --no-pager -c core.pager=cat stash list',
    'git -c user.name="A B" stash',
    'git --git-dir /w/.git --work-tree /w stash',
    'git --git-dir=/w/.git stash',
    'git -C $(git rev-parse --show-toplevel) stash',
    'git -C $W stash',
    'git -C `git rev-parse --show-toplevel` stash',
    'git -C /my\\ dir stash',
    'git -C /w \\\n  stash push',
    'cd /tmp/x && git -C . stash list',
    'cd /tmp/x\nGIT_AUTHOR_NAME="A B" git -C . stash',
    'if git -C . stash; then echo kept; fi',
    'while git -C . stash pop; do :; done',
    'timeout 60 git -C /w stash',
    'env GIT_PAGER=cat git -C /w stash list',
    'echo /w | xargs -I{} git -C {} stash',
    'bash -c "git -C /w stash"',
    '/usr/bin/git -C /w stash',
  ])('refuses %j', (command) => {
    expect(refusalOf(bashCall(command))).toBeDefined();
  });

  it.each([
    'git status && git log --oneline -3',
    'git commit -m "docs: say why we never stash"',
    'git -C /tmp/x log --grep=stash',
    'git -C /tmp/x log -- stash',
    'git log --grep "git stash"',
    'grep -rn "git stash" WORKFLOW.md',
    'grep -n npx README.md',
    'git commit -m "docs: why npx and pkill are refused"',
  ])('lets %j through', (command) => {
    expect(refusalOf(bashCall(command))).toBeUndefined();
  });

  it('leaves git stash with no option to its deny rule', () => {
    expect(refusalOf(bashCall('git stash'))).toBeUndefined();
    expect(settings().permissions.deny).toContain('Bash(git stash:*)');
  });

  it.each(['-C ', '-c a=b ', '--no-pager ', '-C $( '])(
    'answers a hundred thousand of %j',
    (options) => {
      expect(refusalOf(bashCall(`git ${options.repeat(100_000)}x`))).toBeUndefined();
    },
  );
});
