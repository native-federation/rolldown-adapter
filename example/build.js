// `node build.js --watch` rebuilds on every save.
import { runRolldownBuilder } from '@softarc/native-federation-rolldown';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const watch = process.argv.includes('--watch');

for (const name of ['shell', 'remote']) {
  const federation = await runRolldownBuilder(`${name}/federation.config.js`, {
    outputPath: `dist/${name}`,
    dev: watch,
    watch,
  });
  if (!watch) await federation.close();
}

const orchestrator = '@softarc/native-federation-orchestrator/quickstart-v5.mjs';
fs.copyFileSync(fileURLToPath(import.meta.resolve(orchestrator)), 'dist/quickstart-v5.mjs');
fs.copyFileSync('index.html', 'dist/index.html');
