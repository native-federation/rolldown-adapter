// The bundler and the analyzer must look files up alike.
export const resolveOptions = {
  // JavaScript first: a package can ship its TypeScript source beside the built file.
  extensions: ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.json'],
  // TypeScript code imports `b.ts` as `./b.js`.
  extensionAlias: {
    '.js': ['.js', '.ts', '.tsx'],
    '.jsx': ['.jsx', '.tsx'],
    '.mjs': ['.mjs', '.mts'],
  },
};
