import fs from 'node:fs';
import path from 'node:path';
import { ResolverFactory } from 'rolldown/experimental';
import { parseSync, transformSync, Visitor } from 'rolldown/utils';
import { resolveOptions } from './resolve-options.js';

/** An analyzer on Rolldown's own parser and resolver. It reads no tsconfig. */
export const rolldownAnalyzer = () => async () => ({
  aliases: tsConfig => {
    throw new Error(`This analyzer reads no tsconfig (${tsConfig}); list the mappings instead.`);
  },

  resolver(aliases = {}) {
    const files = new ResolverFactory({ ...resolveOptions, symlinks: false });
    return (specifier, fromFile) => {
      // Core passes only exact names, as `aliases()` gives no pattern.
      if (Object.hasOwn(aliases, specifier)) return aliases[specifier].find(isFile) ?? null;
      if (!/^\.{0,2}\//.test(specifier) && !/^\.{1,2}$/.test(specifier)) return null;
      return files.sync(path.dirname(fromFile), specifier).path ?? null;
    };
  },

  imports(file) {
    if (!isScript(file)) return [];
    const edges = [];
    const add = (node, dynamic) => {
      const specifier = node && textOf(node);
      if (typeof specifier === 'string') edges.push({ at: node.start, specifier, dynamic });
    };
    const statement = node => add(node.source);
    new Visitor({
      ImportDeclaration: statement,
      ExportNamedDeclaration: statement,
      ExportAllDeclaration: statement,
      ImportExpression: node => add(node.source, true),
      CallExpression: ({ callee, arguments: [first] }) => {
        if (callee.type === 'Identifier' && callee.name === 'require') add(first);
      },
    }).visit(parse(file, compiled(file)).program);
    return edges
      .sort((a, b) => a.at - b.at)
      .map(({ specifier, dynamic }) => ({
        specifier,
        kind: 'value',
        ...(dynamic && { dynamic }),
      }));
  },

  exports(file) {
    if (!isScript(file)) return null;
    const { program, module, errors } = parse(file);
    if (errors.length > 0 || !module.hasModuleSyntax) return null;
    const imported = new Map(
      module.staticImports.flatMap(({ moduleRequest, entries }) =>
        entries.map(({ importName, localName }) => [
          localName.value,
          { from: moduleRequest.value, imported: importedName(importName) },
        ])
      )
    );
    const variables = new Set(
      program.body
        .filter(node => node.type === 'VariableDeclaration' && node.kind !== 'const')
        .flatMap(node => node.declarations.flatMap(({ id }) => boundNames(id)))
    );
    return module.staticExports
      .flatMap(({ entries }) => entries)
      .filter(({ importName, isType }) => !(isType && importName.kind === 'AllButDefault'))
      .map(({ moduleRequest, importName, exportName, localName, isType }) => {
        if (importName.kind === 'AllButDefault') return { star: moduleRequest.value };
        const name = exportName.kind === 'Default' ? 'default' : exportName.name;
        if (isType) return { name, type: true };
        if (moduleRequest) {
          return { name, from: moduleRequest.value, imported: importedName(importName) };
        }
        const local = localName.name;
        if (imported.has(local)) return { name, ...imported.get(local) };
        // `export default x` keeps the value a variable has at that moment.
        const isExpression = !local || (exportName.kind === 'Default' && variables.has(local));
        return { name, local: isExpression ? 'default' : local };
      });
  },

  onlyForwards(file) {
    if (!isScript(file)) return false;
    const { program, errors } = parse(file, compiled(file));
    return errors.length === 0 && program.body.every(isForward);
  },
});

const isFile = file => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const isScript = file => /\.[mc]?[jt]sx?$/.test(file) && isFile(file);

// JSX brings imports of its own and types disappear, so look at what the bundler sees.
function compiled(file) {
  const text = fs.readFileSync(file, 'utf8');
  return /(ts|x)$/.test(file) ? transformSync(file, text, { tsconfig: false }).code || text : text;
}

function parse(file, text = fs.readFileSync(file, 'utf8')) {
  const result = parseSync(file, text, { sourceType: 'unambiguous' });
  // A top-level `return` is an error in all but a CommonJS file.
  if (result.errors.length === 0 || result.module.hasModuleSyntax) return result;
  return parseSync(file, text, { sourceType: 'commonjs' });
}

const importedName = ({ kind, name }) =>
  ({ NamespaceObject: '*', All: '*', Default: 'default' })[kind] ?? name;

const isForward = node =>
  node.type === 'ImportDeclaration' ||
  node.type === 'ExportAllDeclaration' ||
  (node.type === 'ExportNamedDeclaration' && !node.declaration);

function textOf(node) {
  if (node.type === 'Literal') return node.value;
  if (node.type === 'TemplateLiteral' && node.quasis.length === 1)
    return node.quasis[0].value.cooked;
  return undefined;
}

function boundNames(pattern) {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [pattern.name];
  if (pattern.type === 'AssignmentPattern') return boundNames(pattern.left);
  if (pattern.type === 'RestElement') return boundNames(pattern.argument);
  return (pattern.elements ?? pattern.properties.map(p => p.value ?? p)).flatMap(boundNames);
}
