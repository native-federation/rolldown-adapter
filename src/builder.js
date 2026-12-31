import { federationBuilder } from '@softarc/native-federation';
import {
  createNfWatcher,
  getDefaultCachePath,
  isUnderDir,
  logger,
  sharedMappingDirs,
  syncNfFileWatcher,
} from '@softarc/native-federation/internal';
import path from 'node:path';
import { createRolldownAdapter } from './rolldown-adapter.js';
import { rolldownAnalyzer } from './rolldown-analyzer.js';

/** Builds once and, with `watch`, again after every save. Call `close()` when done. */
export async function runRolldownBuilder(
  federationConfig,
  {
    workspaceRoot = process.cwd(),
    outputPath,
    entryPoints,
    cachePath,
    dev = false,
    watch = false,
    adapterConfig,
  }
) {
  const root = path.resolve(workspaceRoot);
  const cacheRoot = path.resolve(root, cachePath ?? getDefaultCachePath(root));
  const fb = await federationBuilder.init({
    options: {
      workspaceRoot: root,
      outputPath,
      federationConfig,
      entryPoints,
      cacheRoot,
      dev,
      analyzer: rolldownAnalyzer(),
    },
    adapter: createRolldownAdapter(adapterConfig, { workspaceRoot: root, dev }),
  });
  try {
    await fb.build();
  } catch (error) {
    await fb.close();
    throw error;
  }
  const stopWatching = watch
    ? watchForChanges(fb, [path.resolve(root, outputPath), cacheRoot])
    : undefined;

  return {
    get federationInfo() {
      return fb.federationInfo;
    },
    externals: [...fb.bareImports],
    async close() {
      await stopWatching?.();
      await fb.close();
    },
  };
}

function watchForChanges(fb, writtenDirs) {
  let running;
  let closed = false;
  const watcher = createNfWatcher({
    debounceMs: 20,
    onChange: () => {
      running ??= rebuild().finally(() => (running = undefined));
    },
  });
  // Whole folders, to see a new file too. One that a build writes to would never stop building.
  const exposed = Object.values(fb.config.exposes).map(({ file }) =>
    path.dirname(path.resolve(fb.options.workspaceRoot, file))
  );
  const posix = dir => dir.split(path.sep).join('/');
  const written = writtenDirs.map(posix);
  watcher.addPaths(
    [...sharedMappingDirs(fb.config), ...exposed.map(posix)].filter(
      dir => !written.some(w => isUnderDir(w, dir))
    )
  );
  syncNfFileWatcher(watcher, fb.inputs);

  async function rebuild() {
    // The watcher reports files saved together one by one, in one turn.
    await Promise.resolve();
    while (!closed && watcher.get().size > 0) {
      const modifiedFiles = [...watcher.get()];
      watcher.clear();
      try {
        await fb.build({ modifiedFiles, watcher });
        logger.info('Federation rebuild done.');
      } catch (error) {
        // Core builds what this run left in the next one.
        logger.error(error.message);
      }
      syncNfFileWatcher(watcher, fb.inputs);
    }
  }

  return async () => {
    closed = true;
    // First, since a rebuild that ends opens watches again.
    await running;
    await watcher.close();
  };
}
