/**
 * A Claude Code PreToolUse hook for `Bash`, which also runs on the commands of `Monitor`: it refuses `git` with options
 * before `stash` (`git -C <dir> stash`), since every worktree shares one stash list. The deny rules of
 * `.claude/settings.json` refuse `git stash` itself; they match a command's first words, so an option hides it from them.
 * A text that quotes such a command is refused too. It reads the hook's JSON from stdin and exits 2, with the reason on
 * stderr, to refuse the call.
 */
import { readFileSync } from 'node:fs';

const gap = /(?:\s|\\\n)+/.source;
const word = /(?:[^\s"'`$\\]|"[^"]*"|'[^']*'|`[^`]*`|\$\([^)]*\)|\$(?!\()|\\[^\n])+/.source;
const valued = '(?:-[Cc]|--git-dir|--work-tree|--namespace)(?!=)';
const option = `(?:${valued}${gap}${word}|(?!${valued}(?:\\s|\\\\\\n))-${word})`;
const stashing = new RegExp(`\\bgit(?:${gap}${option})+${gap}stash\\b`);

/** Why a `Bash` call with this input is refused, or `undefined` when its command stashes nothing. */
export function refusalOf(input: unknown): string | undefined {
  const toolInput: unknown = Reflect.get(Object(input), 'tool_input');
  const command: unknown = Reflect.get(Object(toolInput), 'command');
  return typeof command === 'string' && stashing.test(command)
    ? 'Never use `git stash`: every worktree shares one stash list; commit to your own branch instead.'
    : undefined;
}

if (import.meta.main) {
  const refusal = refusalOf(JSON.parse(readFileSync(0, 'utf8')));
  if (refusal !== undefined) {
    process.stderr.write(`${refusal}\n`);
    process.exit(2);
  }
}
