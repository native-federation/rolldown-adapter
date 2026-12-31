# @softarc/native-federation-rolldown

The [Rolldown](https://rolldown.rs) adapter for [Native Federation](https://native-federation.com): micro frontends on ES modules and import maps. Written in plain JavaScript, and it needs no TypeScript.

> [!NOTE]
> An early version for the prereleases of core 5, not on npm yet. It needs core `5.0.0-next.8`, exactly.

## Try it

With Node 22.15 or newer and [pnpm](https://pnpm.io):

```sh
pnpm install
pnpm example
```

Open http://localhost:3000. The page is a shell that loads a React component from a remote; both use the same copy of React. The code is in [`example/`](example).

## Use it

Say what the app exposes and shares in `federation.config.mjs`:

```js
import { fromPackageJson, withNativeFederation } from '@softarc/native-federation/config';

export default withNativeFederation({
  name: 'remote',
  exposes: { './widget': './src/widget.jsx' },
  shared: fromPackageJson('package.json', { singleton: true, strictVersion: true }),
});
```

And build it with a small script:

```js
import { runRolldownBuilder } from '@softarc/native-federation-rolldown';

const dev = process.argv.includes('--dev');

const federation = await runRolldownBuilder('federation.config.mjs', {
  outputPath: 'dist',
  dev,
  watch: dev,
});

if (!dev) await federation.close();
```

The [orchestrator](https://github.com/native-federation/orchestrator) loads the `remoteEntry.json` this writes.

### Options

| Option                  | Default                                 |                                                                                                                     |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `outputPath`            | required                                | Where the files go.                                                                                                 |
| `workspaceRoot`         | the current folder                      | What every other path is relative to.                                                                               |
| `entryPoints`           | none                                    | Files you bundle yourself, so that what they import is shared too. Leave `federation.externals` out of that bundle. |
| `cachePath`             | `node_modules/.cache/native-federation` | Where built shared packages are kept.                                                                               |
| `dev`                   | `false`                                 | Development builds of packages, with source maps and without minifying.                                             |
| `watch`                 | `false`                                 | Build again after every save, until `federation.close()`.                                                           |
| `adapterConfig.plugins` | none                                    | Rolldown plugins for your own code. Shared packages are built without them.                                         |
| `analyzer`              | `rolldownAnalyzer()`                    | What reads imports and exports for core.                                                                            |

`runRolldownBuilder` returns `{ federationInfo, externals, close }`. To run core yourself, use `createRolldownAdapter` and `rolldownAnalyzer`.

### Limits

- **TypeScript:** `.ts` and `.tsx` files build, but no tsconfig is read: no `paths`, so no `fromTsConfig`. Name the entry file of a shared folder in the config instead: `sharedMappings: { packages: { '@org/lib': { entries: { '@org/lib': 'lib/index.ts' } } } }`.
- **Decorators** are not compiled. The build passes, and the page fails with a syntax error.
- **JSX** only in `.jsx` and `.tsx` files, with React's automatic runtime.
- **CSS** needs a plugin, since Rolldown bundles none.
- **Workers:** `new Worker(new URL('./worker.js', import.meta.url))` does not build the worker.
- **A package that needs a plugin** cannot be shared: leave it out with `.skip([...])`.
- **Imports that only a plugin brings in** (a `.vue` or `.mdx` file, an injected or redirected import) are not shared: the app gets a copy of its own.
- **Watch** does not see changes in a package linked into `node_modules`.

## Develop

`src/` is what ships; there is no build step. `pnpm test` and `pnpm format` have to pass.

## License

[MIT](LICENSE.md)
