import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { rolldownAnalyzer } from '../src/rolldown-analyzer.js';

const analyzer = await rolldownAnalyzer()({ workspaceRoot: os.tmpdir() });

function fileWith(t, text, name = 'file.js') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nf-rolldown-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, name), text);
  return path.join(dir, name);
}

test('imports, in source order', t => {
  const file = fileWith(
    t,
    `import a from 'a'; export * from './b.js'; const c = () => import(\`c\`); import './d.css'; require('e'); require(c);`
  );
  assert.deepEqual(analyzer.imports(file), [
    { specifier: 'a', kind: 'value' },
    { specifier: './b.js', kind: 'value' },
    { specifier: 'c', kind: 'value', dynamic: true },
    { specifier: './d.css', kind: 'value' },
    { specifier: 'e', kind: 'value' },
  ]);
  const script = fileWith(t, `if (x) return; with (y) module.exports = require('f');`);
  assert.deepEqual(analyzer.imports(script), [{ specifier: 'f', kind: 'value' }]);
  assert.deepEqual(analyzer.imports('/no/such/file.js'), []);
});

test('exports', t => {
  const file = fileWith(
    t,
    `import d, { a as b } from './a.js'; import * as ns from './ns.js';
     let v = 1; const k = 2;
     export { b, ns, d, k as 'a string' }; export * from './s.js'; export * as all from './all.js';
     export const { p, r: [s = 1, ...t] } = {}; export function f() {}
     export default v;`
  );
  assert.deepEqual(analyzer.exports(file), [
    { name: 'b', from: './a.js', imported: 'a' },
    { name: 'd', from: './a.js', imported: 'default' },
    { name: 'ns', from: './ns.js', imported: '*' },
    { name: 'a string', local: 'k' },
    { star: './s.js' },
    { name: 'all', from: './all.js', imported: '*' },
    { name: 'p', local: 'p' },
    { name: 's', local: 's' },
    { name: 't', local: 't' },
    { name: 'f', local: 'f' },
    { name: 'default', local: 'default' },
  ]);
  const defaultOf = text => analyzer.exports(fileWith(t, text)).at(-1);
  assert.deepEqual(defaultOf(`const x = 1; export default x`), { name: 'default', local: 'x' });
  assert.deepEqual(defaultOf(`import { y } from './y.js'; export default y`), {
    name: 'default',
    from: './y.js',
    imported: 'y',
  });
  assert.deepEqual(defaultOf(`export default class {}`), { name: 'default', local: 'default' });
  assert.equal(analyzer.exports(fileWith(t, `export const = ;`)), null);
  assert.equal(analyzer.exports(fileWith(t, `exports.a = 1;`)), null);
});

test('onlyForwards', t => {
  assert.equal(
    analyzer.onlyForwards(fileWith(t, `import './a.js'; export * from './b.js';`)),
    true
  );
  assert.equal(analyzer.onlyForwards(fileWith(t, `export const a = 1;`)), false);
  assert.equal(analyzer.onlyForwards('/no/such/file.js'), false);
});

test('a JSX file imports what the compiler adds', t => {
  const file = fileWith(t, `export const A = () => <><p /></>;`, 'a.jsx');
  assert.deepEqual(analyzer.imports(file), [{ specifier: 'react/jsx-runtime', kind: 'value' }]);
});

test('a TypeScript file: types are no imports, and `./b.js` can be `b.ts`', t => {
  const file = fileWith(
    t,
    `import type { T } from 'types'; export type { T }; export type * from './t.js'; export * from './b.js';`,
    'a.ts'
  );
  const b = path.join(path.dirname(file), 'b.ts');
  fs.writeFileSync(b, `export const b = 1;`);
  assert.deepEqual(analyzer.imports(file), [{ specifier: './b.js', kind: 'value' }]);
  assert.equal(analyzer.onlyForwards(file), true);
  assert.deepEqual(analyzer.exports(file), [{ name: 'T', type: true }, { star: './b.js' }]);
  assert.equal(analyzer.resolver()('./b.js', file), b);
});
