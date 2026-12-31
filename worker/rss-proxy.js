// Minimal Cloudflare Worker CORS proxy for FeedCast receiver.html.
// Deploy via Cloudflare Dashboard (Workers & Pages -> Create Worker -> paste this file)
// or `wrangler deploy`, then set CORS_PROXY_URL in receiver.html to:
//   'https://<your-worker>.<your-subdomain>.workers.dev/?url='

const ALLOWED_ORIGIN = 'https://oncewrittentwiceshy.github.io';
const CACHE_TTL_SECONDS = 300;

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
