import { federationBuilder } from '@softarc/native-federation';
import { withNativeFederation } from '@softarc/native-federation/config';
import { matchesName } from '@softarc/native-federation/internal';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { createRolldownAdapter } from '../src/rolldown-adapter.js';
import { rolldownAnalyzer } from '../src/rolldown-analyzer.js';

export const manifest = (name, fields) => JSON.stringify({ name, version: '1.0.0', ...fields });

/** A workspace on disk, removed when the test ends. */
export function createWorkspace(t, config, files) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'nf-rolldown-'));
  const open = [];
  t.after(async () => {
    await Promise.all(open.map(builder => builder.close()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const abs = file => path.join(root, file);
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(abs(file)), { recursive: true });
    fs.writeFileSync(abs(file), text);
  };
  write('package.json', manifest('workspace', { type: 'module' }));
  write('federation.config.js', `export default ${JSON.stringify(withNativeFederation(config))}`);
  for (const [file, text] of Object.entries(files)) write(file, text);

  return {
    root,
    open,
    abs,
    write,
    async init({ outputPath = 'dist', dev = true, plugins } = {}) {
      const fb = await federationBuilder.init({
        options: {
          workspaceRoot: root,
          outputPath,
          federationConfig: 'federation.config.js',
          cacheRoot: '.cache',
          dev,
          analyzer: rolldownAnalyzer(),
        },
        adapter: createRolldownAdapter({ plugins }, { workspaceRoot: root, dev }),
      });
      open.push(fb);
      return fb;
    },
    published(outputPath = 'dist') {
      const names = fs.readdirSync(abs(outputPath)).sort();
      return Object.fromEntries(
        names.map(name => [name, fs.readFileSync(abs(`${outputPath}/${name}`), 'utf8')])
      );
    },
    run: (outputPath = 'dist') =>
      JSON.parse(
        execFileSync(process.execPath, ['--input-type=module', '-e', RUN], {
          cwd: abs(outputPath),
          encoding: 'utf8',
        })
      ),
  };
}

// Runs the exposed module through importmap.json alone.
const RUN = `
  import { readFileSync } from 'node:fs';
  import { registerHooks } from 'node:module';
  import { pathToFileURL } from 'node:url';
  const { imports } = JSON.parse(readFileSync('importmap.json', 'utf8'));
  const base = pathToFileURL(process.cwd() + '/');
  registerHooks({
    resolve: (name, context, next) =>
      next(Object.hasOwn(imports, name) ? new URL(imports[name], base).href : name, context),
  });
  const [{ outFileName }] = JSON.parse(readFileSync('remoteEntry.json', 'utf8')).exposes;
  console.log(JSON.stringify(await (await import(new URL(outFileName, base).href)).run()));`;

/** What is wrong between remoteEntry.json and the files beside it. */
export function problemsOf(files, externals = []) {
  const { shared, exposes } = JSON.parse(files['remoteEntry.json']);
  const names = shared.flatMap(({ entries }) => Object.keys(entries));
  const named = [
    ...shared.flatMap(({ entries }) => Object.values(entries)),
    ...exposes.map(({ outFileName }) => outFileName),
  ];
  const problems = named.filter(file => !(file in files)).map(file => `${file} is missing`);
  for (const [file, text] of Object.entries(files)) {
    if (!file.endsWith('.js')) continue;
    if (/\brequire\(|process\.env/.test(text)) problems.push(`${file} needs Node`);
    for (const specifier of specifiersOf(file, text)) {
      const known = specifier.startsWith('./')
        ? specifier.slice(2) in files
        : names.includes(specifier) || externals.some(name => matchesName(specifier, name));
      if (!known) problems.push(`${file} imports ${specifier}`);
    }
  }
  return problems;
}

export function specifiersOf(file, text) {
  const { module } = parseSync(file, text);
  return [
    ...module.staticImports.map(i => i.moduleRequest.value),
    ...module.staticExports.flatMap(e => e.entries.map(x => x.moduleRequest?.value)),
    ...module.dynamicImports.map(({ moduleRequest: { start, end } }) =>
      text.slice(start + 1, end - 1)
    ),
  ].filter(Boolean);
}
