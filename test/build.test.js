import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createWorkspace, manifest, problemsOf, specifiersOf } from './workspace.js';

const CONFIG = {
  name: 'app',
  exposes: { './App': './app/index.js' },
  shared: {
    packages: {
      esm: {},
      cjs: {},
      'cjs-function': {},
      'es-module': {},
      live: {},
      uses: {},
      unsplit: { chunks: false },
    },
  },
  sharedMappings: { packages: { '@org/lib': { entries: { '@org/lib': 'lib/index.js' } } } },
  externals: ['host-sdk'],
};

const FILES = {
  'node_modules/esm/package.json': manifest('esm', {
    type: 'module',
    exports: { '.': './index.js', './count': './count.js' },
  }),
  'node_modules/esm/index.js': `export { increment } from './state.js'; export default 'esm default';`,
  'node_modules/esm/count.js': `export { count } from './state.js';`,
  'node_modules/esm/state.js': `
    let n = 0;
    export const increment = () => ++n;
    export const count = () => n;`,
  'node_modules/cjs/package.json': manifest('cjs', {}),
  'node_modules/cjs/index.js': `
    exports.name = 'cjs';
    exports.mode = process.env.NODE_ENV;`,
  'node_modules/cjs-function/package.json': manifest('cjs-function', {}),
  'node_modules/cjs-function/index.js': `module.exports = () => 'called';`,
  'node_modules/es-module/package.json': manifest('es-module', {}),
  'node_modules/es-module/index.js': `
    Object.defineProperty(exports, '__esModule', { value: true });
    exports.default = require('./part');`,
  'node_modules/es-module/part.js': `module.exports = 'own default';`,
  'node_modules/es-module/part.ts': `the source beside the built file`,
  // A default and an export that changes later: a require() has to see the change.
  'node_modules/live/package.json': manifest('live', { type: 'module' }),
  'node_modules/live/index.js': `
    export let n = 0;
    export const bump = () => ++n;
    export default {};`,
  // Requires every kind of shared package, one with a slash at its end.
  'node_modules/uses/package.json': manifest('uses', {}),
  'node_modules/uses/index.js': `
    const cjs = require('cjs/');
    const live = require('live');
    live.bump();
    exports.required = [live.n, cjs.name, require('cjs-function')(), require('es-module').default,
      require('esm').default, require('esm').increment()];
    exports.cjs = cjs;`,
  'node_modules/unsplit/package.json': manifest('unsplit', {
    type: 'module',
    exports: { '.': './index.js', './sub': './sub.js' },
  }),
  'node_modules/unsplit/index.js': `export { x } from './x.js';`,
  'node_modules/unsplit/sub.js': `export { x as sub } from './x.js';`,
  'node_modules/unsplit/x.js': `export const x = 'x';`,
  'lib/index.js': `export { state } from './state.js';`,
  'lib/state.js': `export const state = { text: 'one' };`,
  'app/lazy.js': `import { state } from '@org/lib'; export const lazy = () => 'lazy ' + state.text;`,
  'app/index.js': `
    import cjs, { name, mode } from 'cjs';
    import { increment } from 'esm';
    import { count } from 'esm/count';
    import { x } from 'unsplit';
    import { sub } from 'unsplit/sub';
    import { cjs as required, required as all } from 'uses';
    import { state } from '../lib/state.js';
    import * as lib from '@org/lib';
    export const sdk = () => import('host-sdk');
    export const run = async () => [name, mode, required.name === cjs.name, all, increment(), count(),
      x + sub, state === lib.state, (await import('./lazy.js')).lazy()];`,
};

const returned = (mode, text) => [
  'cjs',
  mode,
  true,
  [1, 'cjs', 'called', 'own default', 'esm default', 1],
  2,
  2,
  'xx',
  true,
  `lazy ${text}`,
];

for (const dev of [true, false]) {
  test(`a full build, dev: ${dev}`, async t => {
    const ws = createWorkspace(t, CONFIG, FILES);
    const fb = await ws.init({ dev });
    await fb.build();
    const files = ws.published();

    assert.deepEqual(problemsOf(files, CONFIG.externals), []);
    const { shared } = JSON.parse(files['remoteEntry.json']);
    assert.deepEqual(shared.flatMap(s => Object.keys(s.entries)).sort(), [
      '@org/lib',
      'cjs',
      'cjs-function',
      'es-module',
      'esm',
      'esm/count',
      'live',
      'unsplit',
      'unsplit/sub',
      'uses',
    ]);
    const importsOf = name => {
      const file = shared.find(s => s.packageName === name).entries[name];
      return specifiersOf(file, files[file]);
    };
    assert.match(importsOf('esm').join(), /^\.\/chunk-/);
    assert.deepEqual(importsOf('unsplit'), []);
    const maps = Object.keys(files).filter(name => name.endsWith('.map'));
    assert.equal(maps.length > 0, dev);
    assert.deepEqual(ws.run(), returned(dev ? 'development' : 'production', 'one'));
  });
}

test('a rebuild publishes what a fresh build does', async t => {
  const ws = createWorkspace(t, CONFIG, FILES);
  const fb = await ws.init();
  await fb.build();

  ws.write('lib/state.js', `export const state = { text: 'two' };`);
  await fb.build({ modifiedFiles: [ws.abs('lib/state.js')] });
  assert.deepEqual(ws.run(), returned('development', 'two'));

  ws.write('app/lazy.js', `export const lazy = () => 'lazy three';`);
  await fb.build({ modifiedFiles: [ws.abs('app/lazy.js')] });
  assert.deepEqual(ws.run(), returned('development', 'three'));

  const fresh = await ws.init({ outputPath: 'fresh' });
  await fresh.build();
  const listed = { ...ws.published() };
  for (const name of Object.keys(listed)) {
    const isOutput = name.endsWith('.json') || fb.outputFiles.some(file => file.fileName === name);
    if (!isOutput) delete listed[name];
  }
  assert.deepEqual(listed, ws.published('fresh'));
  assert.deepEqual([...fb.inputs].sort(), [...fresh.inputs].sort());
});

test('a rebuild recovers from a syntax error', async t => {
  const ws = createWorkspace(t, CONFIG, FILES);
  const fb = await ws.init();
  await fb.build();
  const modifiedFiles = [ws.abs('app/lazy.js')];

  ws.write('app/lazy.js', 'export const = ;');
  await assert.rejects(fb.build({ modifiedFiles }), /Build failed/);
  ws.write('app/lazy.js', `export const lazy = () => 'lazy again';`);
  await fb.build({ modifiedFiles });
  assert.deepEqual(ws.run(), returned('development', 'again'));
});

test('a file only a plugin reads is an input, and a save of it is built', async t => {
  const ws = createWorkspace(
    t,
    { name: 'app', exposes: { './App': './app.js' } },
    { 'app.js': `export const run = () => TEXT;`, 'text.txt': 'one' }
  );
  const plugin = {
    name: 'text',
    transform(code) {
      this.addWatchFile(ws.abs('text.txt'));
      return code.replace('TEXT', JSON.stringify(fs.readFileSync(ws.abs('text.txt'), 'utf8')));
    },
  };
  const fb = await ws.init({ plugins: [plugin] });
  await fb.build();
  assert.equal(ws.run(), 'one');
  assert.ok(fb.inputs.includes(ws.abs('text.txt')));

  ws.write('text.txt', 'two');
  await fb.build({ modifiedFiles: [ws.abs('text.txt')] });
  assert.equal(ws.run(), 'two');
  assert.ok(fb.inputs.includes(ws.abs('text.txt')));
});

test('an aborted build stops, and the next one is whole', async t => {
  const ws = createWorkspace(t, CONFIG, FILES);
  let abort;
  const fb = await ws.init({ plugins: [{ name: 'abort', load: () => abort?.abort() }] });
  await assert.rejects(fb.build({ signal: AbortSignal.abort() }), { name: 'AbortedError' });
  abort = new AbortController();
  const running = fb.build({ signal: abort.signal });
  await assert.rejects(running, { name: 'AbortedError' });
  await fb.build();
  assert.deepEqual(ws.run(), returned('development', 'one'));
});

for (const dev of [true, false]) {
  test(`JSX files share what they compile to, dev: ${dev}`, async t => {
    const ws = createWorkspace(
      t,
      { name: 'app', exposes: { './App': './app.jsx' }, shared: { packages: { react: {} } } },
      {
        'node_modules/react/package.json': manifest('react', {}),
        'node_modules/react/index.js': `exports.name = 'react';`,
        'node_modules/react/jsx-runtime.js': `exports.jsx = (type, props) => type(props);`,
        'app.jsx': `import { Text } from './text.jsx'; export const run = () => <Text value="jsx" />;`,
        'text.jsx': `export const Text = ({ value }) => ['text', value];`,
      }
    );
    await (await ws.init({ dev })).build();
    const { shared } = JSON.parse(ws.published()['remoteEntry.json']);
    assert.deepEqual(
      shared.flatMap(s => Object.keys(s.entries)),
      ['react/jsx-runtime']
    );
    assert.deepEqual(ws.run(), ['text', 'jsx']);
  });
}

test('a TypeScript file fails the build, also without any types in it', async t => {
  const ws = createWorkspace(
    t,
    { name: 'app', exposes: { './App': './app.js' } },
    { 'app.js': `export { run } from './run.ts';`, 'run.ts': `export const run = () => 1;` }
  );
  await assert.rejects((await ws.init()).build(), /TypeScript is not supported: .*run\.ts/);
});

test('a plugin cannot pull a shared package into the bundle', async t => {
  const ws = createWorkspace(t, CONFIG, FILES);
  const resolveId = id => (id === 'cjs' ? ws.abs('node_modules/cjs/index.js') : null);
  await (await ws.init({ plugins: [{ name: 'node-resolve', resolveId }] })).build();
  const files = ws.published();
  const app = JSON.parse(files['remoteEntry.json']).exposes[0].outFileName;
  assert.ok(specifiersOf(app, files[app]).includes('cjs'));
});

for (const query of ['', '?raw']) {
  test(`a file a plugin loads is an input, and a save of it is built, query: '${query}'`, async t => {
    const ws = createWorkspace(
      t,
      { name: 'app', exposes: { './App': './app.js' } },
      {
        'app.js': `import text from './text.txt${query}'; export const run = () => text;`,
        'text.txt': 'one',
      }
    );
    const file = ws.abs('text.txt');
    const plugin = {
      name: 'text',
      resolveId: id => (id === `./text.txt${query}` ? file + query : null),
      load: id =>
        id === file + query
          ? { code: `export default '${fs.readFileSync(file, 'utf8')}'`, moduleType: 'js' }
          : null,
    };
    const fb = await ws.init({ plugins: [plugin] });
    await fb.build();
    assert.ok(fb.inputs.includes(file));
    ws.write('text.txt', 'two');
    await fb.build({ modifiedFiles: [file] });
    assert.equal(ws.run(), 'two');
  });
}

test('a plugin can emit a file, and runs on own code only', async t => {
  const ws = createWorkspace(t, CONFIG, FILES);
  const seen = [];
  const plugin = {
    name: 'emit',
    transform(code, id) {
      seen.push(id);
      if (id.endsWith('lazy.js')) this.emitFile({ type: 'asset', name: 'a.css', source: 'p {}' });
    },
  };
  await (await ws.init({ plugins: [plugin] })).build();
  assert.ok(Object.keys(ws.published()).some(name => /^a-.*\.css$/.test(name)));
  assert.deepEqual(
    seen.filter(id => id.includes('node_modules')),
    []
  );
});
