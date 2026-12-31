import { matchesName } from '@softarc/native-federation/internal';

const REQUIRE = '\0nf-require:';
const NAMESPACE = '\0nf-namespace:';

/** Leaves the names of core bare, and points an import into a shared library to its name. */
export function federationPlugin(bareImports, resolveMappingImport) {
  // Rolldown turns a require() of an external into a shim that throws in a browser.
  const leaveBare = (id, kind) =>
    kind === 'require-call' ? { id: REQUIRE + id } : { id, external: true };

  return {
    name: 'native-federation',
    async resolveId(specifier, importer, { kind, isEntry }) {
      if (isEntry) return null;
      if (specifier.startsWith(NAMESPACE)) return { id: specifier };
      // `require('buffer/')` means the package `buffer`.
      const name = specifier.replace(/(?<=[^./])\/$/, '');
      if (bareImports.some(bare => matchesName(name, bare))) return leaveBare(name, kind);
      if (!resolveMappingImport || !specifier.startsWith('.')) return null;
      const found = await this.resolve(specifier, importer, { kind, skipSelf: true });
      const mapped = found && !found.external && resolveMappingImport(found.id, importer);
      return mapped ? leaveBare(mapped, kind) : found;
    },
    load(id) {
      // Rolldown would compile it, while the analyzer does not read what it imports.
      if (/\.[mc]?tsx?$/.test(id)) throw new Error(`TypeScript is not supported: ${id}`);
      if (id.startsWith(NAMESPACE)) {
        const from = JSON.stringify(id.slice(NAMESPACE.length));
        return { code: `import * as ns from ${from}; export { ns };`, moduleType: 'js' };
      }
      if (id.startsWith(REQUIRE)) {
        const from = JSON.stringify(NAMESPACE + id.slice(REQUIRE.length));
        const code = `module.exports = (${toModuleExports})(require(${from}).ns);`;
        return { code, moduleType: 'js' };
      }
      return null;
    },
  };
}

// Runs in the page: what require() gives for a shared file, as in the esbuild adapter. A file core
// made from CommonJS exports `default` (the real module.exports) and its keys. Another one with a
// default is marked as __esModule for compiled callers, through getters so its exports stay live.
function toModuleExports(ns) {
  // Node's own name for what a require() returns, on the CommonJS files it loads itself.
  if ('module.exports' in ns) return ns['module.exports'];
  if (!('default' in ns)) return ns;
  const value = Object(ns.default);
  const names = Object.keys(value);
  // A package may change a property after it loaded, and a named export may be an inherited one.
  const isCommonJs =
    value === ns.default &&
    Object.keys(ns).every(
      key =>
        key === 'default' || names.includes(key) || ns[key] === undefined || ns[key] === value[key]
    );
  if (isCommonJs) return value;
  if ('__esModule' in ns) return ns;
  const result = Object.defineProperty({}, '__esModule', { value: true });
  for (const key of Object.keys(ns)) {
    Object.defineProperty(result, key, { enumerable: true, get: () => ns[key] });
  }
  return result;
}
