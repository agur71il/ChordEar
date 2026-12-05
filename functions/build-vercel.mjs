// Builds the backend for Vercel (Build Output API v3) into functions/.vercel/output.
// Deploy with: npx vercel deploy --prebuilt --prod (run from functions/).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const out = '.vercel/output';
const func = join(out, 'functions/api.func');

rmSync(out, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

await build({
  entryPoints: ['src/vercel.ts'],
  outfile: join(func, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['shazamio-core'],
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});

// shazamio-core loads its .wasm from disk next to its JS, so ship the package files as-is.
const shazamDir = dirname(require.resolve('shazamio-core/package.json'));
cpSync(shazamDir, join(func, 'node_modules/shazamio-core'), {
  recursive: true,
  filter: (src) => !src.includes(`${join(shazamDir, 'web')}`),
});

writeFileSync(join(func, 'package.json'), JSON.stringify({ type: 'module' }));
writeFileSync(
  join(func, '.vc-config.json'),
  JSON.stringify({
    runtime: 'nodejs22.x',
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    shouldAddHelpers: false,
    maxDuration: 30,
    regions: ['fra1'],
  }),
);
writeFileSync(
  join(out, 'config.json'),
  JSON.stringify({
    version: 3,
    routes: [
      { src: '^/(?:api/)?(recognize|song|feedback|search|candidates|video)/?$', dest: '/api?route=$1' },
      { src: '^/$', status: 200, dest: '/api?route=health' },
    ],
  }),
);
console.log(`Vercel output written to ${out}`);
