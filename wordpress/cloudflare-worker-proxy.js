/**
 * Optional Cloudflare Worker Proxy (Zero-Iframe Same-Origin Routing)
 * Route pattern: sandymusiclab.com/skybrink*
 * Serves the live GitHub Pages deployment directly at https://sandymusiclab.com/skybrink/
 * while keeping the rest of WordPress on WPX completely untouched.
 */
const UPSTREAM = 'https://davidsandyofficial.github.io/skybrink';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const subPath = url.pathname.replace(/^\/skybrink\/?/, '');
    const upstreamUrl = `${UPSTREAM}/${subPath}${url.search}`;

    const res = await fetch(upstreamUrl, {
      method: request.method,
      headers: { Accept: request.headers.get('Accept') || '*/*' },
    });

    const headers = new Headers(res.headers);
    headers.set('X-Served-By', 'skybrink-proxy');
    return new Response(res.body, {
      status: res.status,
      headers,
    });
  },
};
