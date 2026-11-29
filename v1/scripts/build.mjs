import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const displaySource = {
  name: 'display-source',
  setup(context) {
    context.onResolve({ filter: /\?source$/ }, args =>
      ({ path: resolve(args.resolveDir, args.path.slice(0, -7)), namespace: 'display-source' }));
    context.onLoad({ filter: /.*/, namespace: 'display-source' }, async args =>
      ({ contents: await readFile(args.path, 'utf8'), loader: 'text', watchFiles: [args.path] }));
  },
};

export async function buildPage() {
  const [bundle, template, css, font, threeLicense, fontLicense] = await Promise.all([
    build({ entryPoints: ['src/main.js'], bundle: true, minify: true, write: false,
      format: 'iife', target: 'es2022', plugins: [displaySource], legalComments: 'inline' }),
    readFile('src/index.html', 'utf8'),
    readFile('src/style.css', 'utf8'),
    readFile('node_modules/@fontsource/great-vibes/files/great-vibes-latin-400-normal.woff2'),
    readFile('node_modules/three/LICENSE', 'utf8'),
    readFile('node_modules/@fontsource/great-vibes/LICENSE', 'utf8'),
  ]);
  const fontFace = '@font-face{font-family:Great Vibes;src:url(data:font/woff2;base64,'
    + font.toString('base64') + ') format("woff2");font-display:swap}';
  const html = template
    .replace('<!-- CSS -->', () => '<style>' + fontFace + css + '</style>')
    .replace('<!-- SCRIPT -->', () => '<script>' + bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>');
  await mkdir('dist', { recursive: true });
  await Promise.all([
    writeFile('dist/index.html', html),
    writeFile('dist/LICENSES.txt', 'Three.js\n' + threeLicense + '\nGreat Vibes\n' + fontLicense),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildPage();
