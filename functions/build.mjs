// Bundles the functions (and the TS-source @chordear/core workspace package) into lib/index.js.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: ['firebase-functions', 'firebase-admin', 'shazamio-core', '@ffmpeg-installer/ffmpeg'],
  // Bundled CommonJS dependencies may call require(); give them one in the ESM output.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
