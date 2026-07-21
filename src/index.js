export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Route SPA routes (/app, /watch, /browse, /auth, /settings) -> Cloudflare Pages Vite SPA
    if (
      url.pathname.startsWith('/app') ||
      url.pathname.startsWith('/watch') ||
      url.pathname.startsWith('/browse') ||
      url.pathname.startsWith('/auth') ||
      url.pathname.startsWith('/settings')
    ) {
      const targetUrl = `https://hprime-app.pages.dev${url.pathname}${url.search}`;
      return fetch(targetUrl, request);
    }

    // 2. Route Admin Console (/admin) -> Cloudflare Pages Admin Console
    if (url.pathname.startsWith('/admin')) {
      const targetUrl = `https://hprime-admin.pages.dev${url.pathname}${url.search}`;
      return fetch(targetUrl, request);
    }

    // 3. All root and marketing paths (/, /about, /features) -> Cloudflare Pages Landing
    const targetUrl = `https://hprime-landing.pages.dev${url.pathname}${url.search}`;
    return fetch(targetUrl, request);
  },
};
