import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { prettyJSON } from 'hono/pretty-json'

const app = new Hono()

// Middleware: Logging & Formatter
app.use('*', logger())
app.use('*', prettyJSON())

// Security & Canonical Domain Enforcer Middleware + Subdomain Dispatcher
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  const host = url.hostname.toLowerCase()
  const userAgent = (c.req.header('user-agent') || '').toLowerCase()

  // Allowed Search Engine Crawlers & Social Bots for OpenGraph & SEO
  const allowedBots = [
    'googlebot', 'bingbot', 'yandex', 'duckduckbot', 'twitterbot',
    'facebookexternalhit', 'discordbot', 'whatsapp', 'slackbot', 'applebot',
    'telegrambot', 'linkedinbot', 'opengraph', 'embedly', 'quora',
    'pinterest', 'vkshare', 'skypeuripreview', 'outbrain', 'ia_archiver',
    'bot', 'crawler', 'spider', 'preview'
  ]
  const isAllowedBot = allowedBots.some(bot => userAgent.includes(bot))

  // Block Known Automated Scraping Engines on Mutation/Data Requests (except GET/HEAD for web HTML/assets)
  const blockedScrapingAgents = [
    'python-requests', 'python-urllib', 'curl/', 'wget/', 'httpx/',
    'axios/', 'go-http-client', 'postmanruntime/', 'puppeteer',
    'playwright', 'headlesschrome', 'phantomjs', 'scrapy'
  ]

  const method = (c.req.method || '').toUpperCase()
  const isWebAssetOrGet = ['GET', 'HEAD', 'OPTIONS'].includes(method) && !url.pathname.startsWith('/api') && !url.pathname.startsWith('/auth')

  if (!isWebAssetOrGet && !isAllowedBot && blockedScrapingAgents.some(agent => userAgent.includes(agent))) {
    return c.json({ error: 'Access denied. Automated scraping is restricted.' }, 403)
  }

  // --- SUBDOMAIN DISPATCHER ---
  if (host.startsWith('admin.')) {
    return proxyRequest(c, TARGETS.ADMIN)
  }
  if (host.startsWith('stream.')) {
    return proxyRequest(c, TARGETS.STREAM)
  }
  if (url.pathname.startsWith('/api/stream/play') || url.pathname.startsWith('/api/stream/direct') || url.pathname.startsWith('/api/direct')) {
    return proxyRequest(c, TARGETS.DIRECT_CDN)
  }
  if (host.startsWith('cdn.') || host.startsWith('direct.')) {
    return proxyRequest(c, TARGETS.DIRECT_CDN)
  }
  if (url.pathname.startsWith('/api/stream')) {
    return proxyRequest(c, TARGETS.STREAM)
  }
  if (host.startsWith('content.')) {
    return proxyRequest(c, TARGETS.CONTENT)
  }
  if (host.startsWith('search.')) {
    return proxyRequest(c, TARGETS.SEARCH)
  }
  if (host.startsWith('ai.')) {
    return proxyRequest(c, TARGETS.BEHAVIORAL)
  }
  if (host.startsWith('engine.') || host.startsWith('steer.')) {
    return proxyRequest(c, TARGETS.ENGINE)
  }

  // Canonical Domain Redirect for internal Cloudflare staging domains (*.pages.dev & *.workers.dev)
  if (
    (host.endsWith('.workers.dev') || host.endsWith('.pages.dev')) &&
    !url.pathname.startsWith('/_router/health')
  ) {
    if (host.includes('admin')) {
      return c.redirect(`https://admin.hprime.xyz${url.pathname}${url.search}`, 301)
    }
    return c.redirect(`https://hprime.xyz${url.pathname}${url.search}`, 301)
  }

  await next()
})

// Target Origins
const TARGETS = {
  LANDING: 'https://hprime-landing.pages.dev',
  ADMIN: 'https://hprime-admin.pages.dev',
  API: 'https://api.hprime.xyz',
  STREAM: 'https://hprime-stream-worker.hraj1137.workers.dev',
  CONTENT: 'https://content-proxy.v1b3-content.workers.dev',
  SEARCH: 'https://smart-search.anne2356.workers.dev',
  BEHAVIORAL: 'https://behavioral-engine.hraj1137.workers.dev',
  ENGINE: 'https://hprime-edge-control-plane.hraj1137.workers.dev',
  DIRECT_CDN: 'https://couch-potato-pipeline.hraj1137.workers.dev',
}

// ── SUBDOMAIN ROUTING GATE ──────────────────────────────────────────────────
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  const host = (c.req.header('host') || url.hostname).toLowerCase()

  if (host.startsWith('stream.')) {
    return proxyRequest(c, TARGETS.STREAM)
  }
  if (host.startsWith('cdn.') || host.startsWith('direct.')) {
    return proxyRequest(c, TARGETS.DIRECT_CDN)
  }
  if (host.startsWith('content.')) {
    return proxyRequest(c, TARGETS.CONTENT)
  }
  if (host.startsWith('search.')) {
    return proxyRequest(c, TARGETS.SEARCH)
  }
  if (host.startsWith('engine.') || host.startsWith('steer.')) {
    return proxyRequest(c, TARGETS.ENGINE)
  }
  if (host.startsWith('ai.')) {
    return proxyRequest(c, TARGETS.BEHAVIORAL)
  }
  if (host.startsWith('api.')) {
    return proxyRequest(c, TARGETS.API)
  }
  await next()
})

// Helper: Decode Share Token (?s=...)
function decodeShareToken(token) {
  if (!token) return null
  try {
    let base64 = token.replace(/-/g, '+').replace(/_/g, '/')
    while (base64.length % 4) {
      base64 += '='
    }
    const binary = atob(base64)
    const scrambled = decodeURIComponent(escape(binary))

    // Reverse XOR mask with key 42
    const raw = scrambled.split('').map(c => String.fromCharCode(c.charCodeAt(0) ^ 42)).join('')
    const parts = raw.split(':')
    if (parts.length < 3) return null
    const type = parts[0] === 'm' ? 'movie' : 'tv'
    const id = parseInt(parts[1], 10)
    if (isNaN(id)) return null
    return { id, type }
  } catch (e) {
    return null
  }
}

// Helper: Fetch Media Metadata for OpenGraph
async function fetchMediaMetadata(id, type) {
  try {
    const res = await fetch(`${TARGETS.CONTENT}/${type}/${id}`, {
      headers: { 'User-Agent': 'HPrime-Router-OG/1.0' },
      signal: AbortSignal.timeout(3500),
    })
    if (!res.ok) return null
    const json = await res.json()
    const item = json.data || json
    if (!item || !item.id) return null

    const title = item.title || item.name || 'Watch on HPRIME'
    const overview = item.overview || 'Stream high-definition movies & TV series on HPRIME.'
    const imgPath = item.backdropPath || item.posterPath || ''
    const imageUrl = imgPath
      ? (imgPath.startsWith('http') ? imgPath : `https://image.tmdb.org/t/p/w1280${imgPath}`)
      : 'https://hprime.xyz/opengraph-image.png'
    const year = item.releaseDate ? ` (${item.releaseDate.split('-')[0]})` : ''

    return {
      title: `${title}${year} — Watch on HPRIME`,
      overview,
      imageUrl,
      url: `https://hprime.xyz/?id=${id}&type=${type}`,
    }
  } catch (e) {
    console.warn(`[OG-Fetcher] Error fetching media metadata for ${type}:${id}:`, e)
    return null
  }
}

// Helper: Enrich HTML with Dynamic OpenGraph Meta Tags
function enrichHtmlWithOg(html, og) {
  if (!og) return html

  const metaTags = `
    <!-- Dynamic HPRIME OpenGraph Meta Tags -->
    <title>${escapeHtml(og.title)}</title>
    <meta name="description" content="${escapeHtml(og.overview)}" />
    <meta property="og:type" content="video.movie" />
    <meta property="og:site_name" content="HPRIME" />
    <meta property="og:title" content="${escapeHtml(og.title)}" />
    <meta property="og:description" content="${escapeHtml(og.overview)}" />
    <meta property="og:image" content="${escapeHtml(og.imageUrl)}" />
    <meta property="og:image:width" content="1280" />
    <meta property="og:image:height" content="720" />
    <meta property="og:url" content="${escapeHtml(og.url)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(og.title)}" />
    <meta name="twitter:description" content="${escapeHtml(og.overview)}" />
    <meta name="twitter:image" content="${escapeHtml(og.imageUrl)}" />
  `

  let cleanedHtml = html
    .replace(/<title>.*?<\/title>/gi, '')
    .replace(/<meta\s+property=["']og:title["'].*?>/gi, '')
    .replace(/<meta\s+property=["']og:description["'].*?>/gi, '')
    .replace(/<meta\s+property=["']og:image["'].*?>/gi, '')
    .replace(/<meta\s+property=["']og:url["'].*?>/gi, '')
    .replace(/<meta\s+name=["']twitter:card["'].*?>/gi, '')
    .replace(/<meta\s+name=["']twitter:title["'].*?>/gi, '')
    .replace(/<meta\s+name=["']twitter:description["'].*?>/gi, '')
    .replace(/<meta\s+name=["']twitter:image["'].*?>/gi, '')

  return cleanedHtml.replace('<head>', `<head>${metaTags}`)
}

function escapeHtml(str) {
  if (!str) return ''
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

// Main Proxy function with OpenGraph interception
async function proxyRequest(c, targetBaseUrl, overrideTargetUrl) {
  const url = new URL(c.req.url)
  const targetUrl = overrideTargetUrl ? new URL(overrideTargetUrl) : new URL(`${targetBaseUrl}${url.pathname}${url.search}`)

  const headers = new Headers(c.req.raw.headers)

  // Security: Explicitly strip any client-supplied secret/token headers before forwarding
  headers.delete('x-cf-origin-token')
  headers.delete('x-internal-key')
  headers.delete('x-hprime-internal-signature')

  headers.set('X-Forwarded-Host', url.host)
  headers.set('X-Forwarded-Proto', url.protocol.replace(':', ''))
  headers.set('X-Router-Engine', 'Hono-Cloudflare-Worker')

  // Attach Worker Origin Secret to authenticate router to sub-workers
  const originSecret = (c.env && c.env.ROUTER_ORIGIN_SECRET) || 'hp_origin_sec_2026_x9'
  headers.set('x-cf-origin-token', originSecret)
  // Authenticate router to backend workers (content-proxy, stream-worker, etc.)
  // This allows backend workers to verify requests come from the router, not direct client access
  if (c.env && c.env.CONTENT_INTERNAL_SIG) {
    headers.set('x-hprime-internal-signature', c.env.CONTENT_INTERNAL_SIG)
  }

  // Admin bypass token — allows router to bypass rate limits on backend workers
  if (c.env && c.env.ADMIN_BYPASS_TOKEN) {
    headers.set('X-Admin-Key', c.env.ADMIN_BYPASS_TOKEN)
  }

  const requestInit = {
    method: c.req.method,
    headers,
    redirect: 'manual',
  }

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    requestInit.body = c.req.raw.body
  }

  try {
    const response = await fetch(targetUrl.toString(), requestInit)
    const contentType = response.headers.get('content-type') || ''
    const newHeaders = new Headers(response.headers)
    newHeaders.delete('x-powered-by')

    // Rewrite any internal pages.dev Location header targets back to canonical hprime.xyz
    const locationHeader = newHeaders.get('location')
    if (locationHeader && locationHeader.includes('.pages.dev')) {
      newHeaders.set('location', locationHeader.replace(/https:\/\/[a-z0-9-]+\.pages\.dev/gi, 'https://hprime.xyz'))
    }

    // Only process GET HTML responses for media OpenGraph injection
    if (c.req.method === 'GET' && contentType.includes('text/html')) {
      let mediaTarget = null

      const idParam = url.searchParams.get('id')
      const typeParam = url.searchParams.get('type')
      const tokenParam = url.searchParams.get('s')

      if (idParam && typeParam && (typeParam === 'movie' || typeParam === 'tv')) {
        mediaTarget = { id: idParam, type: typeParam }
      } else if (tokenParam) {
        mediaTarget = decodeShareToken(tokenParam)
      }

      if (mediaTarget) {
        const ogData = await fetchMediaMetadata(mediaTarget.id, mediaTarget.type)
        if (ogData) {
          const rawHtml = await response.text()
          const enrichedHtml = enrichHtmlWithOg(rawHtml, ogData)

          newHeaders.delete('content-length')

          return new Response(enrichedHtml, {
            status: response.status,
            statusText: response.statusText,
            headers: newHeaders,
          })
        }
      }
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders,
    })
  } catch (err) {
    console.error(`Proxy Error [${targetUrl.toString()}]:`, err)
    return c.json({ error: 'Gateway Error', message: err.message }, 502)
  }
}

// ── 1. ROUTER HEALTH ENDPOINT ─────────────────────────────────────────────────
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

// ── 1.5 CAPACITOR HTTP INTERCEPTOR ───────────────────────────────────────────
// Capacitor apps route requests through /_capacitor_http_interceptor_?u=<url>
// This route decodes the target URL and proxies to the correct backend
app.all('/_capacitor_http_interceptor_', (c) => {
  const targetUrl = c.req.query('u')
  if (!targetUrl) {
    return c.json({ error: 'Missing target URL parameter' }, 400)
  }

  const url = new URL(targetUrl)

  // Route to correct backend based on target hostname
  if (url.hostname.startsWith('content.')) {
    return proxyRequest(c, TARGETS.CONTENT, targetUrl)
  }
  if (url.hostname.startsWith('search.')) {
    return proxyRequest(c, TARGETS.SEARCH, targetUrl)
  }
  if (url.hostname.startsWith('ai.')) {
    return proxyRequest(c, TARGETS.BEHAVIORAL, targetUrl)
  }
  if (url.hostname.startsWith('stream.') || url.hostname.includes('heistotron')) {
    return proxyRequest(c, TARGETS.STREAM, targetUrl)
  }
  if (url.hostname.startsWith('engine.') || url.hostname.startsWith('steer.')) {
    return proxyRequest(c, TARGETS.ENGINE, targetUrl)
  }

  // Default: proxy to API
  return proxyRequest(c, TARGETS.API, targetUrl)
})

// ── 2. BACKEND API ROUTES (/api/*) ────────────────────────────────────────────
app.all('/api/*', (c) => proxyRequest(c, TARGETS.API))
app.all('/api', (c) => proxyRequest(c, TARGETS.API))

// ── 3. ADMIN CONSOLE ROUTES (/admin, /admin/*) ────────────────────────────────
app.all('/admin/*', (c) => proxyRequest(c, TARGETS.ADMIN))
app.all('/admin', (c) => proxyRequest(c, TARGETS.ADMIN))

// ── 4. DEFAULT PUBLIC ROUTER (hprime.xyz & www.hprime.xyz) ───────────────────
app.all('*', async (c) => {
  // Public Domain (hprime.xyz & www.hprime.xyz) -> Proxy to Astro Marketing Landing Page
  return proxyRequest(c, TARGETS.LANDING)
})

export default app
