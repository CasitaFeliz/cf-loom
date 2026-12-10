import { unbrokenLineOf } from '@cf-loom/contract/internal';

/** Lines as the CLI writes them: each with its line breaks escaped, ended by LF. */
export function textOf(lines: readonly string[]): string {
  return lines.map((line) => `${unbrokenLineOf(line)}\n`).join('');
}
