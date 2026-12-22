// Builds the two optional libraries into single files, so the page needs no build step and no CDN.
import { build } from 'esbuild';
import { readFileSync, copyFileSync, writeFileSync } from 'node:fs';

const out = [];
for (const [pkg, file] of [['@anthropic-ai/sdk', 'anthropic.js'], ['@mlc-ai/web-llm', 'web-llm.js']]) {
  const dir = `node_modules/${pkg}`;
  const meta = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  await build({ entryPoints: [pkg], bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'es2022', outfile: `vendor/${file}`, external: ['node:*', 'url', 'fs', 'path', 'ws', 'perf_hooks'], legalComments: 'none', logLevel: 'error' });
  const licence = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find((f) => { try { readFileSync(`${dir}/${f}`); return true; } catch { return false; } });
  if (licence) copyFileSync(`${dir}/${licence}`, `vendor/${file}.LICENSE.txt`);
  out.push(`${file}: ${pkg} ${meta.version}, ${meta.license}`);
}
writeFileSync('vendor/VERSIONS.txt', `${out.join('\n')}\n`);
console.log(out.join('\n'));
