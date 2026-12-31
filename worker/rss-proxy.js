// Minimal Cloudflare Worker CORS proxy for FeedCast receiver.html.
// Deploy via Cloudflare Dashboard (Workers & Pages -> Create Worker -> paste this file)
// or `wrangler deploy`, then set CORS_PROXY_URL in receiver.html to:
//   'https://<your-worker>.<your-subdomain>.workers.dev/?url='

const ALLOWED_ORIGIN = 'https://oncewrittentwiceshy.github.io';
const CACHE_TTL_SECONDS = 300;
const IMAGE_CACHE_TTL_SECONDS = 86400;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function corsHeaders(origin) {
  const allow = origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function isBlockedHostname(hostname) {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  );
}

async function handleImageProxy(target, headers) {
  const upstream = await fetch(target.href, {
    headers: {
      'User-Agent': 'FeedCast-Image-Proxy/1.0',
      'Accept': 'image/*,*/*;q=0.5'
    },
    cf: { cacheTtl: IMAGE_CACHE_TTL_SECONDS, cacheEverything: true }
  });

  if (!upstream.ok) {
    return new Response(`Upstream image error: HTTP ${upstream.status}`, {
      status: upstream.status,
      headers
    });
  }

  const contentType = (upstream.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    return new Response('Upstream URL did not return an image', {
      status: 415,
      headers
    });
  }

  const contentLength = Number(upstream.headers.get('Content-Length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    return new Response('Image exceeds size limit', {
      status: 413,
      headers
    });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      ...headers,
      'Content-Type': upstream.headers.get('Content-Type') || 'application/octet-stream',
      'Cache-Control': `public, max-age=${IMAGE_CACHE_TTL_SECONDS}`,
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'GET') {
      return new Response('Method Not Allowed', { status: 405, headers });
    }

    const reqUrl = new URL(request.url);
    const targetRaw = reqUrl.searchParams.get('url');
    if (!targetRaw) {
      return new Response('Missing ?url= parameter', { status: 400, headers });
    }

    let target;
    try {
      target = new URL(targetRaw);
    } catch {
      return new Response('Invalid URL', { status: 400, headers });
    }

    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return new Response('Only http/https URLs are allowed', { status: 400, headers });
    }
    if (isBlockedHostname(target.hostname)) {
      return new Response('Blocked target host', { status: 403, headers });
    }

    try {
      if (reqUrl.pathname === '/img') {
        return await handleImageProxy(target, headers);
      }

      const upstream = await fetch(target.href, {
        headers: {
          'User-Agent': 'FeedCast-RSS-Proxy/1.0',
          'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5'
        },
        cf: { cacheTtl: CACHE_TTL_SECONDS, cacheEverything: true }
      });

      const body = await upstream.text();
      return new Response(body, {
        status: upstream.status,
        headers: {
          ...headers,
          'Content-Type': upstream.headers.get('Content-Type') || 'application/xml; charset=utf-8',
          'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`
        }
      });
    } catch (err) {
      return new Response(`Upstream fetch failed: ${err.message || err}`, {
        status: 502,
        headers
      });
    }
  }
};
