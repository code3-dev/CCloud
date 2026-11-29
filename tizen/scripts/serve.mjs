/**
 * Static preview server for the built widget.
 *
 * Usage:  npm run serve   (or: node scripts/serve.mjs --port 5000)
 *
 * The TV build is a plain bundle, so serving dist/ over HTTP is enough to exercise the
 * UI in a desktop browser. AVPlay is absent there, so the app falls back to the HTML5
 * player - that path is for layout and navigation checks, not for TV behaviour.
 *
 * The live CCloud API sends no CORS headers. A Tizen widget reaches it directly because
 * config.xml declares <access origin="*">; a browser cannot. This server therefore:
 *   - injects `window.__CCLOUD_PREVIEW__ = true` into index.html, which makes the bundle
 *     call `/__api/...` instead of the remote origin, and
 *   - proxies `/__api/...` to the real service with permissive CORS headers.
 * No data is fabricated: every response comes from the live API.
 *
 * Opening the page with `?harness=1` additionally injects `/__harness.js`, a fake AVPlay that
 * makes the unmodified bundle use the TV player path in a desktop browser, and enables
 * `/__stream?url=...`, a Range-capable same-origin proxy for the real MKV. Both are development
 * aids only; `dist/`, the widget and the TV code are untouched.
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', 'dist');
const upstreamApi = 'https://server-hi-speed-iran.info/api';

const argPort = process.argv.indexOf('--port');
const port = Number(argPort >= 0 ? process.argv[argPort + 1] : process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
};

/**
 * Relays an upstream fetch body to the browser response without letting a dropped connection
 * crash the dev server.
 *
 * The subtitle scanner deliberately aborts Range requests when the user seeks, and the CDN then
 * closes the socket mid-body. Node's fetch surfaces that as an `error` event on the web stream, and
 * an unhandled `error` on a Readable is fatal for the process. Here the failure is expected: the
 * browser is gone or aborted, so both sides are torn down quietly.
 */
function relayBody(upstream, request, response) {
  if (!upstream.body) {
    response.end();
    return;
  }
  const body = Readable.fromWeb(upstream.body);
  const destroy = () => {
    body.destroy();
    if (!response.writableEnded) response.destroy();
  };
  body.on('error', destroy);
  request.on('aborted', destroy);
  response.on('close', destroy);
  body.pipe(response);
}

function resolveInsideRoot(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(root, relative);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) return null;
  return resolved;
}

async function proxyApi(request, response, pathname, search) {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,HEAD,OPTIONS',
      'access-control-allow-headers': '*',
    });
    response.end();
    return;
  }

  const target = `${upstreamApi}${pathname}${search}`;
  try {
    const upstream = await fetch(target, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: { accept: 'application/json, text/plain, */*' },
      redirect: 'follow',
    });

    const headers = {
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
    };
    // Do not forward content-length: Node's fetch transparently decompresses, so the
    // upstream length would describe the compressed body and truncate the response.

    response.writeHead(upstream.status, headers);
    relayBody(upstream, request, response);
    console.log(`${upstream.status} proxy ${pathname}${search}`);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
    } else {
      response.writeHead(502, {
        'access-control-allow-origin': '*',
        'content-type': 'text/plain; charset=utf-8',
      });
      response.end(`Preview proxy failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.log(`502 proxy ${pathname}${search}`);
  }
}

/**
 * Same-origin Range proxy for the harness. It forwards the browser's `Range` header to the real
 * CDN and relays status 206 and the range headers, so the production subtitle scanner validates
 * exactly what it would on the TV, where CORS does not apply.
 */
async function proxyStream(request, response, search) {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,HEAD,OPTIONS',
      'access-control-allow-headers': 'range,content-type',
      'access-control-expose-headers': 'content-range,content-length,etag,last-modified,accept-ranges',
    });
    response.end();
    return;
  }
  const params = new URLSearchParams(search);
  const target = params.get('url');
  let parsed;
  try {
    parsed = new URL(target || '');
  } catch (error) {
    parsed = null;
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    response.writeHead(400, { 'content-type': 'text/plain' });
    response.end('A valid http(s) url query parameter is required.');
    return;
  }

  const forward = {};
  if (request.headers.range) forward.range = request.headers.range;
  try {
    const upstream = await fetch(parsed.href, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: forward,
      redirect: 'follow',
    });
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-expose-headers':
        'content-range,content-length,etag,last-modified,accept-ranges',
      'cache-control': 'no-store',
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
    };
    for (const name of ['content-range', 'content-length', 'etag', 'last-modified', 'accept-ranges']) {
      const value = upstream.headers.get(name);
      if (value) headers[name] = value;
    }
    response.writeHead(upstream.status, headers);
    if (request.method === 'HEAD') response.end();
    else relayBody(upstream, request, response);
    console.log(`${upstream.status} stream ${forward.range || 'full'} ${parsed.pathname.split('/').pop()}`);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
    } else {
      response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`Stream proxy failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    console.log(`502 stream ${forward.range || 'full'}`);
  }
}

const server = createServer(async (request, response) => {
  try {
    await route(request, response);
  } catch (error) {
    // A preview request must never take the whole dev server down.
    console.error('[preview] request failed', request.url, error);
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Preview request failed.');
    } else {
      response.destroy();
    }
  }
});

async function route(request, response) {
  const rawUrl = request.url || '/';
  const [pathname, search = ''] = rawUrl.split('?');
  const query = search ? `?${search}` : '';

  if (pathname === '/__api' || pathname.startsWith('/__api/')) {
    await proxyApi(request, response, pathname.slice('/__api'.length) || '/', query);
    return;
  }

  if (pathname === '/__stream') {
    await proxyStream(request, response, search);
    return;
  }

  if (pathname === '/__harness.js') {
    const harnessPath = path.join(here, 'harness', 'preview-avplay.js');
    try {
      const body = await readFile(harnessPath);
      response.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': body.length,
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch (error) {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('Harness script not found.');
    }
    return;
  }

  const filePath = resolveInsideRoot(rawUrl);
  if (!filePath) {
    response.writeHead(403, { 'content-type': 'text/plain' });
    response.end('Forbidden');
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';

    // Only the preview build gets the proxy flag; the packaged dist/ is not rewritten.
    if (filePath === path.join(root, 'index.html')) {
      const harness = new URLSearchParams(search).get('harness') === '1';
      const html = await readFile(filePath, 'utf8');
      const injected = html.replace(
        '<head>',
        `<head>\n    <script>window.__CCLOUD_PREVIEW__ = true;</script>${
          harness ? '\n    <script src="/__harness.js"></script>' : ''
        }`
      );
      const body = Buffer.from(injected, 'utf8');
      response.writeHead(200, {
        'content-type': type,
        'content-length': body.length,
        'cache-control': 'no-store',
      });
      response.end(body);
      console.log(`200 ${rawUrl}`);
      return;
    }

    response.writeHead(200, {
      'content-type': type,
      'content-length': info.size,
      'cache-control': 'no-store',
    });
    const file = createReadStream(filePath);
    file.on('error', () => response.destroy());
    response.on('close', () => file.destroy());
    file.pipe(response);
    console.log(`200 ${rawUrl}`);
  } catch (error) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end(`Not found: ${rawUrl}`);
    console.log(`404 ${rawUrl}`);
  }
}

if (!process.argv.includes('--quiet')) {
  console.log(`CCloud preview: http://${host}:${port}/  (serving ${root})`);
  console.log('Desktop preview uses the HTML5 player; AVPlay is TV-only.');
  console.log('API calls are proxied to the live service via /__api (no mock data).');
}

server.listen(port, host, () => {
  console.log(`Ready. Press Ctrl+C to stop.`);
});
