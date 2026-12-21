'use strict';
/* Builds the static web/PWA version of Drivesafe into dist-web/. Usage: node scripts/build-web.js */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist-web');
const r = (...p) => path.join(root, ...p);
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
  fs.copyFileSync(r(from), path.join(out, to));
};

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

esbuild.buildSync({
  entryPoints: [r('src/web/api.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['safari15', 'chrome100', 'firefox100'],
  outfile: path.join(out, 'api.js'),
});

copy('node_modules/leaflet/dist/leaflet.js', 'vendor/leaflet/leaflet.js');
copy('node_modules/leaflet/dist/leaflet.css', 'vendor/leaflet/leaflet.css');
for (const f of fs.readdirSync(r('node_modules/leaflet/dist/images'))) copy(`node_modules/leaflet/dist/images/${f}`, `vendor/leaflet/images/${f}`);
for (const f of ['app.js', 'icons.js', 'style.css']) copy(`src/renderer/${f}`, f);
for (const f of ['web.css', 'register-sw.js', 'manifest.webmanifest']) copy(`src/web/${f}`, f);
for (const f of fs.readdirSync(r('src/web/icons'))) copy(`src/web/icons/${f}`, `icons/${f}`);
fs.writeFileSync(path.join(out, '.nojekyll'), '');

// Page body is shared with the desktop app.
const desktop = fs.readFileSync(r('src/renderer/index.html'), 'utf8');
const body = desktop.slice(desktop.indexOf('<body>') + 6, desktop.indexOf('<script')).replace(/\s+$/, '');
const page = fs.readFileSync(r('src/web/index.html'), 'utf8').replace('<!--BODY-->', body);
fs.writeFileSync(path.join(out, 'index.html'), page);

// Service worker with the list of app-shell files and a content-based version.
const files = [];
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else files.push(path.relative(out, p).split(path.sep).join('/'));
  }
})(out);
const shell = ['./', ...files.filter((f) => !f.startsWith('.'))];
const hash = require('crypto').createHash('sha1');
for (const f of files) hash.update(fs.readFileSync(path.join(out, f)));
const sw = fs
  .readFileSync(r('src/web/sw.js'), 'utf8')
  .replace('__VERSION__', hash.digest('hex').slice(0, 10))
  .replace('__SHELL__', JSON.stringify(shell));
fs.writeFileSync(path.join(out, 'sw.js'), sw);
console.log('Built dist-web with', files.length + 1, 'files');
