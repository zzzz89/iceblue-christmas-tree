import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { buildPage } from './build.mjs';

const watching = process.argv.includes('--watch');
if (watching) {
  await buildPage();
  let queued;
  let pending = Promise.resolve();
  watch('src', () => {
    clearTimeout(queued);
    queued = setTimeout(() => {
      pending = pending.then(buildPage).catch(console.error);
    }, 120);
  });
}
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path !== '/' && path !== '/index.html') {
    res.writeHead(404).end();
    return;
  }
  try {
    const html = await readFile('dist/index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8', 'Cache-Control': 'no-store' });
    res.end(html);
  } catch (error) {
    console.error(error.message);
    res.writeHead(503).end('Run npm run build first.');
  }
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
