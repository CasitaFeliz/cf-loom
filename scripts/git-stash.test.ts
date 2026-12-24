import { describe, expect, it } from 'vitest';
import { refusalOf } from './git-stash.ts';

function bashCall(command: string): unknown {
  return JSON.parse(`{"tool_name":"Bash","tool_input":{"command":${JSON.stringify(command)}}}`);
}

describe('the git stash hook', () => {
  it.each([
    'git stash',
    'git -C /home/me/cf-loom-12 stash pop',
    'git -C "/home/me/a folder" stash',
    'git --no-pager -c core.pager=cat stash list',
    'cd /tmp/x && git -C . stash list',
    'cd /tmp/x\nGIT_PAGER=cat git -C . stash',
    'if true; then git -C . stash; fi',
    'echo "$(git -C . stash list)"',
  ])('refuses %j', (command) => {
    expect(refusalOf(bashCall(command))).toBeDefined();
  });

  it.each([
    'git status && git log --oneline -3',
    'git commit -m "docs: say why we never stash"',
    'git -C /tmp/x log --grep=stash',
    'git log --grep "git stash"',
    'grep -rn "git stash" WORKFLOW.md',
    'grep -n npx README.md',
    'git commit -m "docs: why npx and pkill are refused"',
  ])('lets %j through', (command) => {
    expect(refusalOf(bashCall(command))).toBeUndefined();
  });

  it('answers a command of a hundred thousand options with no value', () => {
    expect(refusalOf(bashCall(`git ${'-C '.repeat(100_000)}x`))).toBeUndefined();
  });
});
