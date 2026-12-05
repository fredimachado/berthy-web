import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PARTS,
  diffLines,
  manifestLines,
  tokenize,
  type Line,
  type PartId,
} from '../src/lib/manifest-preview.ts';

const selections = Array.from(
  { length: 2 ** PARTS.length },
  (_, mask) => new Set<PartId>(PARTS.filter((_, i) => mask & (1 << i)).map((p) => p.id)),
);
const texts = (lines: Line[]) => lines.map((l) => l.text);

test('every manifest has unique line keys and no trailing spaces or tabs', () => {
  for (const s of selections) {
    const lines = manifestLines(s);
    assert.equal(new Set(lines.map((l) => l.key)).size, lines.length);
    for (const { text } of lines) assert.doesNotMatch(text, /\s$|\t/);
  }
});

test('the diff turns every manifest into every other one', () => {
  for (const a of selections) {
    for (const b of selections) {
      const before = manifestLines(a);
      const after = manifestLines(b);
      const ops = diffLines(before, after);
      const from = ops.flatMap((o) =>
        o.type === 'add' ? [] : [o.type === 'edit' ? o.from : o.text],
      );
      const to = ops.flatMap((o) =>
        o.type === 'remove' ? [] : [o.type === 'edit' ? o.to : o.text],
      );
      assert.deepEqual(from, texts(before));
      assert.deepEqual(to, texts(after));
    }
  }
});

test('a line that depends on the choice is edited in place', () => {
  const ops = diffLines(manifestLines(new Set(['db'])), manifestLines(new Set(['db', 'cache'])));
  assert.deepEqual(
    ops.filter((o) => o.type === 'edit'),
    [
      {
        type: 'edit',
        key: 'api.depends_on',
        from: '    depends_on: [postgres]',
        to: '    depends_on: [postgres, redis]',
      },
    ],
  );
});

test('tokens cover every character of every line', () => {
  for (const { text } of manifestLines(new Set(PARTS.map((p) => p.id)))) {
    assert.equal(
      tokenize(text)
        .map((t) => t.text)
        .join(''),
      text,
    );
  }
});

test('tokens colour keys, strings, numbers, comments and punctuation', () => {
  assert.deepEqual(tokenize('    depends_on: [postgres, redis]'), [
    { kind: 'plain', text: '    ' },
    { kind: 'key', text: 'depends_on' },
    { kind: 'punct', text: ':' },
    { kind: 'plain', text: ' ' },
    { kind: 'punct', text: '[' },
    { kind: 'str', text: 'postgres' },
    { kind: 'punct', text: ',' },
    { kind: 'plain', text: ' ' },
    { kind: 'str', text: 'redis' },
    { kind: 'punct', text: ']' },
  ]);
  assert.deepEqual(tokenize('        - backup: main-db').slice(1, 3), [
    { kind: 'punct', text: '-' },
    { kind: 'plain', text: ' ' },
  ]);
  assert.equal(tokenize('    stateful: true').at(-1)!.kind, 'num');
  assert.equal(tokenize('        replicas: 2').at(-1)!.kind, 'num');
  assert.equal(tokenize('    schedule: "30 2 * * *"').at(-1)!.kind, 'str');
  assert.equal(tokenize('  # A comment: with a colon').at(-1)!.kind, 'com');
});
