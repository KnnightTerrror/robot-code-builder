// Builds the app from src/: src/gen.js, src/sim.js and src/app.js go inside src/page.html.
//   docs/index.html          the website (GitHub Pages serves the docs folder)
//   robot-code-builder.html  the same page without <html>/<head>, for hosts that add their own
//   desktop/app/index.html   with --desktop: the page for the desktop app, which works offline
// Usage: node tools/build.js [--desktop]
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const page = read('src/page.html');
const parts = { gen: read('src/gen.js'), sim: read('src/sim.js'), app: read('src/app.js') };

Object.entries(parts).forEach(([name, js]) => {
  if (/<\/script/i.test(js)) throw new Error(`src/${name}.js contains "</script", which would end the script tag early.`);
  if (!page.includes(`<!-- @${name} -->`)) throw new Error(`src/page.html has no <!-- @${name} --> marker.`);
});

// A function replacement keeps "$1" and friends inside the scripts from being treated as patterns.
let out = page;
Object.entries(parts).forEach(([name, js]) => {
  out = out.replace(`<!-- @${name} -->`, () => `<script>\n${js}</script>`);
});

const target = path.join(root, 'robot-code-builder.html');
fs.writeFileSync(target, out);
console.log(`Wrote robot-code-builder.html (${(Buffer.byteLength(out) / 1024).toFixed(1)} KB)`);

// A copy wrapped in the same skeleton the Artifact host adds, for testing on a local server.
const skeleton = '<!doctype html><html><head><meta charset=utf8>' +
  '<meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}' +
  'body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>' +
  '</head><body>' + out + '</body></html>';
fs.mkdirSync(path.join(root, '.preview'), { recursive: true });
fs.writeFileSync(path.join(root, '.preview', 'index.html'), skeleton);

// The website: a complete HTML document. Everything before the top bar belongs in <head>.
const cut = out.indexOf('<header class="topbar">');
if (cut < 0) throw new Error('src/page.html has no <header class="topbar">.');
const icon = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
  '<rect width="32" height="32" rx="7" fill="#16202a"/><rect x="7" y="11" width="18" height="4" rx="2" fill="#dda900"/>' +
  '<rect x="7" y="17" width="18" height="4" rx="2" fill="#21934b"/></svg>');
const site = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
  '<meta name="description" content="Fill in what is on your FRC robot and get WPILib 2026 Java code: subsystems, buttons, autos with PathPlanner, AprilTag vision and a simulator that runs in the browser.">\n' +
  `<link rel="icon" href="${icon}">\n` +
  out.slice(0, cut).replace(/<meta name="claude:[^>]*>\n?/g, '') +
  '</head>\n<body>\n' + out.slice(cut) + '</body>\n</html>\n';
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'index.html'), site);
// No Jekyll on GitHub Pages: the site is one finished page.
fs.writeFileSync(path.join(root, 'docs', '.nojekyll'), '');
console.log(`Wrote docs/index.html (${(Buffer.byteLength(site) / 1024).toFixed(1)} KB)`);

if (process.argv.includes('--desktop')) buildDesktop(site);

/**
 * The page for the desktop app: the website, made to work with no internet. JSZip and the fonts
 * go inside the page, and a Content Security Policy stops it from loading anything from the
 * network. The fonts and JSZip come from node_modules, so run `npm install` first.
 */
function buildDesktop(page) {
  const mod = (p) => {
    const file = path.join(root, 'node_modules', p);
    if (!fs.existsSync(file)) throw new Error(`node_modules/${p} is missing. Run "npm install" first.`);
    return file;
  };
  const fonts = [
    ['Barlow Condensed', 'barlow-condensed', [500, 600, 700]],
    ['Barlow', 'barlow', [400, 500, 600]],
    ['JetBrains Mono', 'jetbrains-mono', [400, 600]],
  ];
  const faces = fonts.flatMap(([family, id, weights]) => weights.map((weight) => {
    const data = fs.readFileSync(mod(`@fontsource/${id}/files/${id}-latin-${weight}-normal.woff2`)).toString('base64');
    return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;` +
      `src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  }));
  const jszip = fs.readFileSync(mod('jszip/dist/jszip.min.js'), 'utf8').replace(/<\/script/gi, '<\\/script');

  let out = page;
  const fontLinks = out.match(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\n?/g) || [];
  if (fontLinks.length !== 3) throw new Error(`Expected 3 Google Fonts tags in the page, found ${fontLinks.length}.`);
  out = out.replace(fontLinks[0], () => `<style>\n${faces.join('\n')}\n</style>\n`);
  fontLinks.slice(1).forEach((tag) => { out = out.replace(tag, () => ''); });
  const zipTag = /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jszip\/[^"]+"><\/script>/;
  if (!zipTag.test(out)) throw new Error('Could not find the JSZip script tag in the page.');
  out = out.replace(zipTag, () => `<script>\n${jszip}\n</script>`);
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; " +
    "img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  out = out.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  if (/<(script|link)[^>]+(src|href)="https?:/i.test(out)) throw new Error('The desktop page still loads something from the internet.');

  const dir = path.join(root, 'desktop', 'app');
  fs.mkdirSync(path.join(dir, 'licenses'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), out);
  fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(dir, 'icon.png'));
  // The fonts (SIL Open Font License) and JSZip (MIT) ship with their licenses.
  fonts.forEach(([, id]) => fs.copyFileSync(mod(`@fontsource/${id}/LICENSE`), path.join(dir, 'licenses', `${id}-font-OFL.txt`)));
  fs.copyFileSync(mod('jszip/LICENSE.markdown'), path.join(dir, 'licenses', 'jszip-LICENSE.md'));
  console.log(`Wrote desktop/app/index.html (${(Buffer.byteLength(out) / 1024).toFixed(1)} KB, works offline)`);
}
