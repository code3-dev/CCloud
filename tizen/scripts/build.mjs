/**
 * Build pipeline for the CCloud Tizen widget.
 *
 * - Bundles src/main.ts with esbuild for Chromium 76 (Tizen 6.0 on the target TV).
 * - Copies the static shell, styles, fonts, images, config.xml and icon into dist/.
 * - `--watch` keeps a rebuild loop alive and re-copies static files when they change.
 *
 * The resulting dist/ directory is a complete Tizen web project and is what
 * scripts/package.ps1 signs into a .wgt.
 */
import { build, context } from 'esbuild';
import { copyFile, cp, mkdir, rm } from 'node:fs/promises';
import { watch as watchFs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dist = path.join(root, 'dist');
const watchMode = process.argv.includes('--watch');

const STATIC = {
  html: path.join(root, 'src', 'index.html'),
  cssDir: path.join(root, 'src', 'styles'),
  assetsDir: path.join(root, 'src', 'assets'),
  config: path.join(root, 'config.xml'),
  icon: path.join(root, 'icon', 'icon.png'),
  license: path.join(root, 'LICENSE'),
};

async function prepareDist() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, 'styles'), { recursive: true });
  await mkdir(path.join(dist, 'assets'), { recursive: true });
}

async function copyStatic() {
  await copyFile(STATIC.html, path.join(dist, 'index.html'));
  await cp(STATIC.cssDir, path.join(dist, 'styles'), { recursive: true });
  await cp(STATIC.assetsDir, path.join(dist, 'assets'), { recursive: true });
  await copyFile(STATIC.config, path.join(dist, 'config.xml'));
  await copyFile(STATIC.icon, path.join(dist, 'icon.png'));
  await copyFile(STATIC.license, path.join(dist, 'LICENSE'));
}

const buildOptions = {
  entryPoints: [path.join(root, 'src', 'main.ts')],
  outfile: path.join(dist, 'app.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome76'],
  charset: 'utf8',
  legalComments: 'none',
  minify: !watchMode,
  sourcemap: watchMode ? 'inline' : false,
  logLevel: 'warning',
  banner: {
    js: '/* CCloud for Samsung Tizen TV - bundled build, no framework runtime. */',
  },
};

async function main() {
  await prepareDist();
  await copyStatic();

  if (!watchMode) {
    await build(buildOptions);
    console.log(`[build] dist ready: ${dist}`);
    return;
  }

  const ctx = await context(buildOptions);
  await ctx.watch();
  console.log('[watch] esbuild watching src/main.ts');

  let pending = false;
  watchFs(path.join(root, 'src'), { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const name = String(filename).replace(/\\/g, '/');
    if (name.endsWith('.ts')) return; // esbuild handles TypeScript itself.
    if (pending) return;
    pending = true;
    setTimeout(async () => {
      pending = false;
      try {
        await copyStatic();
        console.log(`[watch] copied static change: ${name}`);
      } catch (error) {
        console.error('[watch] static copy failed', error);
      }
    }, 120);
  });

  watchFs(path.join(root, 'config.xml'), () => {
    copyFile(STATIC.config, path.join(dist, 'config.xml')).catch((error) =>
      console.error('[watch] config copy failed', error)
    );
  });
}

main().catch((error) => {
  console.error('[build] failed', error);
  process.exitCode = 1;
});
