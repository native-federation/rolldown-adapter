import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = { '.html': 'text/html', '.json': 'application/json' };
const port = process.env.PORT ?? 3000;

http
  .createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = path.join('dist', pathname === '/' ? 'index.html' : pathname);
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile())
      return response.writeHead(404).end();
    response.setHeader('content-type', TYPES[path.extname(file)] ?? 'text/javascript');
    response.end(fs.readFileSync(file));
  })
  .listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
