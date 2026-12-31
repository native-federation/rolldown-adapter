# @softarc/native-federation-rolldown

The [Rolldown](https://rolldown.rs) adapter for [Native Federation](https://native-federation.com): micro frontends on ES modules and import maps. Plain JavaScript, without TypeScript: for apps written in JavaScript, with or without JSX.

> [!NOTE]
> An early version for the prereleases of core 5, not on npm yet. It needs core `5.0.0-next.8`, exactly.

## Try it

The [playground](https://github.com/native-federation/playground/tree/main/rolldown) has a small example: a shell that loads a React component from a remote.

## Use it

Needs Node 22.15 or newer. Until it is on npm, install it from GitHub:

```sh
pnpm add -D @softarc/native-federation@5.0.0-next.8 github:native-federation/rolldown-adapter
```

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

`runRolldownBuilder` returns `{ federationInfo, externals, close }`. To run core yourself, use `createRolldownAdapter` and `rolldownAnalyzer`.

### Limits

- **TypeScript** is not supported: a `.ts` file fails the build, and no tsconfig is read, so there is no `fromTsConfig`. To share a folder, name its entry file in the config: `sharedMappings: { packages: { '@org/lib': { entries: { '@org/lib': 'lib/index.js' } } } }`.
- **JSX** only in `.jsx` files, with React's automatic runtime.
- **CSS** needs a plugin, since Rolldown bundles none.
- **Workers:** `new Worker(new URL('./worker.js', import.meta.url))` does not build the worker.
- **A package that needs a plugin** cannot be shared: leave it out with `.skip([...])`.
- **Imports that only a plugin brings in** (a `.vue` or `.mdx` file, an injected or redirected import) are not shared: the app gets a copy of its own.
- **Watch** does not see changes in a package linked into `node_modules`.

## Develop

`src/` is what ships; there is no build step. `pnpm test` and `pnpm format` have to pass.

## License

[MIT](LICENSE.md)
