import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { runRolldownBuilder } from '../src/index.js';
import { createWorkspace } from './workspace.js';

const CONFIG = {
  name: 'app',
  exposes: { './App': './app/index.js' },
  externals: ['host-sdk'],
  sharedMappings: { packages: { '@org/lib': { entries: { '@org/lib': 'lib/index.js' } } } },
};
const FILES = {
  'app/index.js': `import { lib } from '@org/lib'; import { text } from './text.js';
    export const run = () => [lib, text];`,
  'app/text.js': `export const text = 'one';`,
  'lib/index.js': `export const lib = 'lib';`,
};

async function start(t, config, files, options) {
  const ws = createWorkspace(t, config, files);
  const federation = await runRolldownBuilder('federation.config.js', {
    workspaceRoot: ws.root,
    outputPath: 'dist',
    cachePath: '.cache',
    dev: true,
    ...options,
  });
  ws.open.push(federation);
  return { ws, federation };
}

async function until(expected, read) {
  let last;
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(20)) {
    try {
      assert.deepEqual((last = read()), expected);
      return;
    } catch {
      // A run can also hit files that a build is replacing.
    }
  }
  assert.deepEqual(last, expected);
}

test('builds once without watch', async t => {
  const { ws, federation } = await start(t, CONFIG, FILES);
  assert.equal(federation.federationInfo.name, 'app');
  assert.ok(federation.externals.includes('host-sdk'));
  assert.deepEqual(ws.run(), ['lib', 'one']);
});

test('watch rebuilds on a save, and recovers from a broken one', async t => {
  const { ws } = await start(t, CONFIG, FILES, { watch: true });
  ws.write('app/text.js', `export const text = 'two';`);
  await until(['lib', 'two'], ws.run);

  ws.write('app/text.js', `export const = ;`);
  await sleep(200);
  assert.deepEqual(ws.run(), ['lib', 'two']);
  ws.write('lib/index.js', `export const lib = 'new lib';`);
  await sleep(200);
  ws.write('app/text.js', `export const text = 'three';`);
  await until(['new lib', 'three'], ws.run);

  // The import is saved before the file it names exists.
  ws.write('app/text.js', `export { text } from './new.js';`);
  await sleep(200);
  ws.write('app/new.js', `export const text = 'new';`);
  await until(['new lib', 'new'], ws.run);

  for (let i = 0; i <= 30; i++) {
    ws.write('app/text.js', `export const text = ${i};`);
    await sleep(i);
  }
  await until(['new lib', 30], ws.run);
});

test('watch does not build again for what a build wrote', async t => {
  const config = {
    ...CONFIG,
    sharedMappings: { packages: { '@org/lib': { entries: { '@org/lib': 'lib.js' } } } },
  };
  const { ws } = await start(
    t,
    config,
    { ...FILES, 'lib.js': `export const lib = 'root';` },
    { watch: true }
  );
  ws.write('app/text.js', `export const text = 'two';`);
  await until(['root', 'two'], ws.run);
  await sleep(200);
  const written = () => fs.statSync(ws.abs('dist/remoteEntry.json')).mtimeMs;
  const before = written();
  await sleep(500);
  assert.equal(written(), before);
});

test('close during a rebuild leaves no watch open', async t => {
  const rebuilding = Promise.withResolvers();
  let builds = 0;
  const plugin = {
    name: 'rebuilding',
    buildStart: () => void (++builds > 2 && rebuilding.resolve()),
  };
  const { ws, federation } = await start(t, CONFIG, FILES, {
    watch: true,
    adapterConfig: { plugins: [plugin] },
  });
  assert.equal(builds, 2);
  ws.write('app/text.js', `export const text = 'two';`);
  await rebuilding.promise;
  await federation.close();
  // Node lets go of a closed watch a moment later. An open one keeps the process alive.
  await sleep(50);
  assert.ok(!process.getActiveResourcesInfo().includes('FSEventWrap'));
});

test('a failed first build throws', async t => {
  const files = { ...FILES, 'app/text.js': `export const = ;` };
  await assert.rejects(start(t, CONFIG, files, { watch: true }));
});
