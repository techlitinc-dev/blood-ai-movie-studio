// Prebundle Scene3D (@topview/3d-builder) into a self-contained static ES module for FLICKLONG's
// zero-build SPA, plus Draco decoder, built-in CC-BY-4.0 assets and license notices.
//
// Usage:
//   export PATH="$HOME/.local/node/bin:$PATH"
//   node scripts/build_stage3d.mjs [path-to-topview-3d-builder-checkout]
//
// If no checkout path is given, uses $TOPVIEW3D_SRC, or data/tmp/stage3d-src (cloned at pinned commit).
// Build dependencies are installed into data/tmp/stage3d-build-deps (under gitignored data/).

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PIN_COMMIT = '631c08c8fd352b4ff83df33aa9a74a4563f4674b';
const REPO_URL = 'https://github.com/topviewai/topview-3d-builder.git';

const builderSrcRel = 'editor/packages/builder/src';
const styleNames = [
  'fonts.css', 'tokens.css', 'base.css', 'layout.css', 'viewport.css', 'inspector.css',
  'library.css', 'timeline.css', 'film.css', 'dialog.css', 'tutorial.css', 'dropdown.css', 'tooltip.css',
];

function resolveSrc() {
  const arg = process.argv[2] || process.env.TOPVIEW3D_SRC || '';
  const target = path.resolve(ROOT, arg || 'data/tmp/stage3d-src');
  if (!fs.existsSync(path.join(target, builderSrcRel, 'index.ts'))) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    execFileSync('git', ['clone', REPO_URL, target], { stdio: 'inherit' });
  }
  try {
    execFileSync('git', ['-C', target, 'checkout', PIN_COMMIT], { stdio: 'ignore' });
  } catch {}
  if (!fs.existsSync(path.join(target, builderSrcRel, 'index.ts'))) {
    throw new Error(`Builder source not found at ${target}`);
  }
  return target;
}

function ensureDeps() {
  const depsDir = path.join(ROOT, 'data/tmp/stage3d-build-deps');
  fs.mkdirSync(depsDir, { recursive: true });
  fs.writeFileSync(path.join(depsDir, 'package.json'), JSON.stringify({ name: 'stage3d-build-deps', private: true, type: 'module' }, null, 2));
  if (!fs.existsSync(path.join(depsDir, 'node_modules/esbuild/package.json'))) {
    execFileSync('npm', [
      'install', '--no-audit', '--no-fund', '--prefix', depsDir,
      'react@18.3.1', 'react-dom@18.3.1', 'three@0.184.0', 'mobx@6.13.2', 'mobx-react-lite@4.1.0',
      'zod@3.24.2', 'mediabunny@1.56.3', 'esbuild@0.28.2',
    ], { stdio: 'inherit' });
  }
  return depsDir;
}

function copyDirFiles(src, dst, filter = () => true) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    if (fs.statSync(s).isDirectory()) copyDirFiles(s, path.join(dst, name), filter);
    else if (filter(s)) fs.copyFileSync(s, path.join(dst, name));
  }
}

const srcRoot = resolveSrc();
const depsDir = ensureDeps();
const esbuild = createRequire(path.join(depsDir, 'package.json'))('esbuild');

const workIn = path.join(depsDir, 'build-src');
const workOut = path.join(depsDir, 'out');
fs.rmSync(workIn, { recursive: true, force: true });
fs.rmSync(workOut, { recursive: true, force: true });
fs.mkdirSync(workIn, { recursive: true });
fs.mkdirSync(workOut, { recursive: true });

const entryTemplate = fs.readFileSync(path.join(ROOT, 'scripts/stage3d_entry.jsx'), 'utf8');
const entryPath = path.join(workIn, 'entry.jsx');
fs.writeFileSync(entryPath, entryTemplate.replaceAll('__TOPVIEW_SRC__', srcRoot));

const cssPath = path.join(workIn, 'styles-input.css');
const cssBody = styleNames
  .map(n => `@import ${JSON.stringify(path.join(srcRoot, builderSrcRel, 'styles', n))};`)
  .join('\n');
fs.writeFileSync(cssPath, cssBody + '\n');

await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  minify: true,
  sourcemap: false,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: [path.join(depsDir, 'node_modules')],
  outfile: path.join(workOut, 'stage3d.mjs'),
  logLevel: 'warning',
});

await esbuild.build({
  entryPoints: [cssPath],
  bundle: true,
  minify: true,
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  outfile: path.join(workOut, 'styles.css'),
  logLevel: 'warning',
});

const dstRoot = path.join(ROOT, 'server/web_static/stage3d');
fs.rmSync(dstRoot, { recursive: true, force: true });
fs.mkdirSync(dstRoot, { recursive: true });

fs.copyFileSync(path.join(workOut, 'stage3d.mjs'), path.join(dstRoot, 'stage3d.mjs'));
fs.copyFileSync(path.join(workOut, 'styles.css'), path.join(dstRoot, 'styles.css'));
copyDirFiles(path.join(workOut, 'fonts'), path.join(dstRoot, 'fonts'));
fs.copyFileSync(path.join(ROOT, 'scripts/stage3d_light.css'), path.join(dstRoot, 'integration-light.css'));

// Draco decoder from Three r184 (matches GLB KHR_draco_mesh_compression)
copyDirFiles(
  path.join(depsDir, 'node_modules/three/examples/jsm/libs/draco'),
  path.join(dstRoot, 'draco'),
  s => ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'].includes(path.basename(s)),
);

// Built-in assets (CC BY 4.0) + manifest + attribution notices
const builtinDst = path.join(dstRoot, 'builtin');
copyDirFiles(path.join(srcRoot, 'builtin-assets'), builtinDst, s => /\.(json|glb|webp)$/.test(s));
fs.copyFileSync(path.join(srcRoot, 'builtin-assets/LICENSE'), path.join(builtinDst, 'LICENSE'));
fs.copyFileSync(path.join(srcRoot, 'builtin-assets/NOTICE'), path.join(builtinDst, 'NOTICE'));
fs.copyFileSync(path.join(srcRoot, 'LICENSE'), path.join(dstRoot, 'LICENSE'));
fs.copyFileSync(path.join(srcRoot, 'NOTICE'), path.join(dstRoot, 'NOTICE'));

// Font OFL license texts alongside emitted woff2 files
const fontSrc = path.join(srcRoot, builderSrcRel, 'styles/fonts');
if (fs.existsSync(fontSrc)) {
  for (const n of fs.readdirSync(fontSrc)) {
    if (n.endsWith('.txt')) fs.copyFileSync(path.join(fontSrc, n), path.join(dstRoot, 'fonts', n));
  }
}

fs.writeFileSync(path.join(dstRoot, 'BUILD-INFO.json'), JSON.stringify({
  upstream: REPO_URL,
  commit: PIN_COMMIT,
  builder_version: JSON.parse(fs.readFileSync(path.join(srcRoot, 'editor/packages/builder/package.json'), 'utf8')).version,
  built_at: new Date().toISOString(),
}, null, 2) + '\n');

console.log('Built static 3D Stage assets into', dstRoot);
