import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { prettyJSON } from 'hono/pretty-json'

const app = new Hono()

// Middleware
app.use('*', logger())
app.use('*', prettyJSON())

// Target Origins
const TARGETS = {
  APP: 'https://hprime-app.pages.dev',
  LANDING: 'https://hprime-landing.pages.dev',
  ADMIN: 'https://hprime-admin.pages.dev',
  API: 'https://api.hprime.xyz',
}

// Proxy helper function
async function proxyRequest(c, targetBaseUrl) {
  const url = new URL(c.req.url)
  const targetUrl = new URL(`${targetBaseUrl}${url.pathname}${url.search}`)

  // Clone headers and set forwarded headers
  const headers = new Headers(c.req.raw.headers)
  headers.set('X-Forwarded-Host', url.host)
  headers.set('X-Forwarded-Proto', url.protocol.replace(':', ''))
  headers.set('X-Router-Engine', 'Hono-Cloudflare-Worker')

  // Prepare proxy request options
  const requestInit = {
    method: c.req.method,
    headers,
    redirect: 'manual',
  }

  // Attach body for non-GET/HEAD methods
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    requestInit.body = c.req.raw.body
  }

  try {
    const response = await fetch(targetUrl.toString(), requestInit)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  } catch (err) {
    console.error(`Proxy Error [${targetUrl.toString()}]:`, err)
    return c.json({ error: 'Gateway Error', message: err.message }, 502)
  }
}

// ── 1. ROUTER HEALTH & METRICS ENDPOINTS ──────────────────────────────────────
app.get('/_router/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'HPrime Unified Edge Router',
    framework: 'Hono',
    platform: 'Cloudflare Workers',
    timestamp: new Date().toISOString(),
    targets: TARGETS,
  })
})

// ── 2. BACKEND API ROUTES (/api/*) ────────────────────────────────────────────
app.all('/api/*', (c) => proxyRequest(c, TARGETS.API))
app.all('/api', (c) => proxyRequest(c, TARGETS.API))

// ── 3. WEB APP ROUTES (/app, /browse, /watch, /movies, /tv, /search, /auth, /settings) ──
const appPrefixes = ['/app', '/browse', '/watch', '/movies', '/tv', '/search', '/auth', '/settings']

appPrefixes.forEach((prefix) => {
  app.all(`${prefix}/*`, (c) => proxyRequest(c, TARGETS.APP))
  app.all(prefix, (c) => proxyRequest(c, TARGETS.APP))
})

// ── 4. ADMIN CONSOLE ROUTES (/admin, /admin/*) ────────────────────────────────
app.all('/admin/*', (c) => proxyRequest(c, TARGETS.ADMIN))
app.all('/admin', (c) => proxyRequest(c, TARGETS.ADMIN))

// ── 5. STATIC ASSET ROUTES & BUNDLES ──────────────────────────────────────────
app.all('/_next/*', (c) => proxyRequest(c, TARGETS.APP))
app.all('/assets/*', (c) => proxyRequest(c, TARGETS.APP))

// ── 6. LANDING & MARKETING ROUTES (Default Fallback) ──────────────────────────
// Handles root path "/" and all unspecified marketing pages
app.all('*', (c) => proxyRequest(c, TARGETS.LANDING))

export default app
