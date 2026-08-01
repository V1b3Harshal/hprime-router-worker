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
  if (host.startsWith('stream.')) {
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
  APP: 'https://hprime.pages.dev',
  LANDING: 'https://hprime-landing.pages.dev',
  ADMIN: 'https://hprime-admin.pages.dev',
  API: 'https://api.hprime.xyz',
  STREAM: 'https://stream-proxy.hraj1137.workers.dev',
  CONTENT: 'https://content-proxy.v1b3-content.workers.dev',
  SEARCH: 'https://smart-search.anne2356.workers.dev',
  BEHAVIORAL: 'https://behavioral-engine.hraj1137.workers.dev',
}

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
async function proxyRequest(c, targetBaseUrl) {
  const url = new URL(c.req.url)
  const targetUrl = new URL(`${targetBaseUrl}${url.pathname}${url.search}`)

  const headers = new Headers(c.req.raw.headers)
  headers.set('X-Forwarded-Host', url.host)
  headers.set('X-Forwarded-Proto', url.protocol.replace(':', ''))
  headers.set('X-Router-Engine', 'Hono-Cloudflare-Worker')
  headers.set('X-HPrime-Internal-Signature', 'HPRIME_INTERNAL_EDGE_AUTH_2026_v9x7')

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

// ── 2. BACKEND API ROUTES (/api/*) ────────────────────────────────────────────
app.all('/api/*', (c) => proxyRequest(c, TARGETS.API))
app.all('/api', (c) => proxyRequest(c, TARGETS.API))

// ── 3. ADMIN CONSOLE ROUTES (/admin, /admin/*) ────────────────────────────────
app.all('/admin/*', (c) => proxyRequest(c, TARGETS.ADMIN))
app.all('/admin', (c) => proxyRequest(c, TARGETS.ADMIN))

// ── 4. EXPLICIT REACT APP ROUTES (/browse, /watch, /movies, /movie, /tv, /tv-series, /series, /search, /auth, /settings, /profile, /list, /history, /person) ──
const appPrefixes = ['/browse', '/watch', '/movies', '/movie', '/tv', '/tv-series', '/series', '/search', '/auth', '/settings', '/profile', '/list', '/history', '/person', '/notifications', '/privacy', '/terms', '/app']

appPrefixes.forEach((prefix) => {
  app.all(`${prefix}/*`, (c) => proxyRequest(c, TARGETS.APP))
  app.all(prefix, (c) => proxyRequest(c, TARGETS.APP))
})

// ── 5. STATIC ASSETS FOR VITE APP (/assets/*, *.png, *.svg, *.ico, *.json) ────────────────────────
app.all('/assets/*', (c) => proxyRequest(c, TARGETS.APP))

// ── 6. SMART ROOT DOMAIN ROUTER (https://hprime.xyz/) ──────────────────────────
// Swaps seamlessly between Landing Page and React App on the exact same root URL!
app.all('*', async (c) => {
  const cookieHeader = c.req.raw.headers.get('cookie') || ''
  const url = new URL(c.req.url)

  const tokenParam = url.searchParams.get('s')
  const idParam = url.searchParams.get('id')
  const appParam = url.searchParams.has('app')
  const isValidShareToken = tokenParam ? Boolean(decodeShareToken(tokenParam)) : false
  const hasLandingParam = url.searchParams.has('landing')
  const isAppModeCookie = cookieHeader.includes('hprime_mode=app')

  // Explicit override: ?landing=true forces landing page and clears app mode cookie
  if (hasLandingParam) {
    const response = await proxyRequest(c, TARGETS.LANDING)
    const newHeaders = new Headers(response.headers)
    newHeaders.set('Set-Cookie', 'hprime_mode=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; Secure')
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders,
    })
  }

  const userAgent = c.req.raw.headers.get('user-agent') || ''
  const isCapacitorNative = userAgent.includes('Capacitor') || c.req.raw.headers.has('x-capacitor-server-url')

  // Strictly require valid hprime_mode=app cookie OR ?app=true OR ?id=... OR verified share token (?s=...) OR native Capacitor app
  if (isAppModeCookie || appParam || idParam || isValidShareToken || isCapacitorNative) {
    const response = await proxyRequest(c, TARGETS.APP)
    const newHeaders = new Headers(response.headers)
    if (!isAppModeCookie) {
      newHeaders.set('Set-Cookie', 'hprime_mode=app; Path=/; Max-Age=31536000; SameSite=Lax; Secure')
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders,
    })
  }

  // Default for fresh visitors & manual address bar attempts -> Landing Page (Astro)
  return proxyRequest(c, TARGETS.LANDING)
})

export default app
