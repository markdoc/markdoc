#!/usr/bin/env node
const { buildSync } = require('esbuild');

const shared = {
  bundle: true,
  // Let older browsers import Markdoc. Only formatting needs lookbehind.
  supported: {
    'class-static-blocks': false,
    'regexp-lookbehind-assertions': false,
  },
  entryPoints: ['index.ts'],
  outdir: 'dist',
  sourcemap: 'external',
  external: [],
  format: 'esm',
};

buildSync({ ...shared, format: 'cjs' });
buildSync({ ...shared, outExtension: { '.js': '.mjs' } });
buildSync({ ...shared, entryPoints: ['src/renderers/react/react.ts'] });
