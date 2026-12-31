import { AbortedError } from '@softarc/native-federation/internal';
import { createRequire } from 'node:module';
import path from 'node:path';
import { rolldown, VERSION } from 'rolldown';
import { federationPlugin } from './federation-plugin.js';
import { resolveOptions } from './resolve-options.js';

const { name: packageName, version } = createRequire(import.meta.url)('../package.json');

/**
 * The build adapter for one `federationBuilder.init`. `plugins` are Rolldown plugins for the app's
 * own code; shared packages are built without them, as core keeps those between builds.
 */
export function createRolldownAdapter(
  { plugins = [] } = {},
  { workspaceRoot = process.cwd(), dev = false } = {}
) {
  const bundles = new Map();

  return {
    sharedCacheKey: { adapter: `${packageName}@${version}`, options: { rolldown: VERSION, dev } },

    async setup(name, options) {
      bundles.set(name, options);
    },

    // From scratch each time, so nothing has to be dropped for `modifiedFiles`.
    async build(name, { signal } = {}) {
      const { kind, entryPoints, bareImports, resolveMappingImport, outdir, chunks, platform } =
        bundles.get(name);
      const run = async entries => {
        if (signal?.aborted) throw new AbortedError('[rolldown] aborted');
        const modules = [];
        const bundle = await rolldown({
          cwd: workspaceRoot,
          input: Object.fromEntries(entries.map(e => [e.outName, e.fileName])),
          platform: platform ?? 'browser',
          tsconfig: false,
          preserveEntrySignatures: 'strict',
          resolve: resolveOptions,
          transform: {
            define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production') },
          },
          onLog: failOnUnresolved,
          plugins: [
            // First, so no plugin can pull a shared package into the bundle.
            federationPlugin(bareImports, resolveMappingImport),
            ...(kind === 'shared' ? [] : plugins),
            {
              name: 'modules',
              buildEnd() {
                modules.push(...this.getModuleIds());
              },
            },
          ],
        });
        try {
          const { output } = await bundle.write({
            dir: outdir,
            format: 'esm',
            entryFileNames: '[name]',
            chunkFileNames: '[name]-[hash].js',
            assetFileNames: '[name]-[hash][extname]',
            sourcemap: dev,
            minify: !dev,
            codeSplitting: chunks,
          });
          // `watchFiles` leaves out a file whose path has a query.
          return { output, inputs: [...modules, ...(await bundle.watchFiles)] };
        } finally {
          await bundle.close();
        }
      };
      // Rolldown refuses several inputs without code splitting.
      const runs = await Promise.all((chunks ? [entryPoints] : entryPoints.map(e => [e])).map(run));
      if (signal?.aborted) throw new AbortedError('[rolldown] aborted');

      const outputs = new Map();
      for (const file of runs.flatMap(({ output }) => output)) {
        const fileName = path.join(outdir, file.fileName);
        outputs.set(fileName, { fileName, ...kindOf(file) });
      }
      // A plugin can add a query to a path, as in `./text.txt?raw`.
      const read = runs.flatMap(r => r.inputs).map(file => file.split('?')[0]);
      const inputs = new Set(read.filter(file => path.isAbsolute(file)));
      return { outputs: [...outputs.values()], inputs: [...inputs] };
    },

    async dispose(name) {
      if (name === undefined) bundles.clear();
      else bundles.delete(name);
    },
  };
}

function kindOf({ type, isEntry, name }) {
  if (type === 'asset') return { kind: 'asset' };
  return isEntry ? { kind: 'entry', entry: name } : { kind: 'chunk' };
}

// Rolldown only warns, and leaves the import in.
function failOnUnresolved(level, log, next) {
  if (log.code === 'UNRESOLVED_IMPORT') throw new Error(log.message);
  next(level, log);
}
