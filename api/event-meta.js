// Serves the app for /events/:slug with that event's title, date and picture in the
// link-preview tags, so a shared link shows a proper card in WhatsApp and Teams.
// Reads only the public_events view with the publishable key. Falls back to the plain page.
export const config = { runtime: 'edge' }

const envUrl = (process.env.VITE_SUPABASE_URL || '').trim()
const envKey = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim()
const SUPABASE_URL = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(envUrl) ? envUrl : 'https://ifytvyavdxgyiphavsgn.supabase.co'
const KEYS = [...new Set([envKey.startsWith('sb_publishable_') ? envKey : '', 'sb_publishable_CB0e7hd9aORW-O-nwicAAQ_me8VbQxK'].filter(Boolean))]

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${MONTHS[m - 1]} ${y}` }
const time = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }

// keep in step with src/lib/propertySlug.ts
const propertySlug = (name) => name.toLowerCase().replace(/^(uga|the)\s+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const lookup = async (path) => {
  let res
  for (const key of KEYS) { // the key the site is built with first, then the known public key
    res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: key } })
    if (res.ok) break
  }
  return res
}

function withTags(page, { title, desc, image, url, type }) {
  const tags = [['og:title', title], ['og:description', desc], ['og:image', image], ['og:url', url], ['og:type', type]]
  return page
    .replace(/<meta property="og:(title|description|image|type)"[^>]*>\s*/g, '')
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)} · UGA Arena</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}" />`)
    .replace('</head>', `${tags.map(([p, c]) => `    <meta property="${p}" content="${esc(c)}" />`).join('\n')}\n  </head>`)
}

export default async function handler(req) {
  const url = new URL(req.url)
  const slug = url.searchParams.get('slug') || ''
  const propKey = (url.searchParams.get('property') || '').toLowerCase()
  const page = await fetch(new URL('/index.html', url.origin)).then((r) => r.text())
  let reason = 'start'
  const html = (body, cache) => new Response(body, { headers: { 'x-arena-meta': reason, 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' } })
  try {
    if (propKey) {
      if (!/^[a-z0-9-]{1,60}$/.test(propKey)) { reason = 'bad-property'; return html(page, 'no-cache') }
      const pr = await lookup('public_properties?select=code,name')
      reason = `property-${pr.status}`
      const p = pr.ok ? (await pr.json()).find((x) => propertySlug(x.name) === propKey.replace(/^(uga|the)-/, '') || x.code.toLowerCase() === propKey) : null
      if (!p) return html(page, 'no-cache')
      reason = 'ok'
      return html(withTags(page, { title: `${p.name} staff welfare`, desc: `Events, committee and notices for everyone at ${p.name}.`,
        image: `${url.origin}/og.png`, url: `${url.origin}/properties/${propertySlug(p.name)}`, type: 'website' }), 'public, max-age=0, s-maxage=300')
    }
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) { reason = 'bad-slug'; return html(page, 'no-cache') }
    const res = await lookup(`public_events?slug=eq.${slug}&select=name,description,banner_url,start_date,end_date,start_time,end_time,venue,property`)
    reason = `lookup-${res.status}-${SUPABASE_URL === envUrl ? 'env' : 'default'}-url`
    const e = res.ok ? (await res.json())[0] : null
    if (!e) return html(page, 'no-cache')
    reason = 'ok'
    const when = `${day(e.start_date)}${e.end_date !== e.start_date ? ` – ${day(e.end_date)}` : ''}${e.start_time ? ` · ${time(e.start_time)}${e.end_time ? ` – ${time(e.end_time)}` : ''}` : ''}`
    const desc = [when, e.venue, e.description].filter(Boolean).join(' · ').slice(0, 280)
    const image = e.banner_url || `${url.origin}/og.png`
    const tags = [
      ['og:title', e.name], ['og:description', desc], ['og:image', image], ['og:url', `${url.origin}/events/${slug}`], ['og:type', 'article'],
    ]
    let out = page
      .replace(/<meta property="og:(title|description|image|type)"[^>]*>\s*/g, '')
      .replace(/<meta property="og:image:(width|height)"[^>]*>\s*/g, e.banner_url ? '' : '$&')
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(e.name)} · UGA Arena</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(desc)}" />`)
    out = out.replace('</head>', `${tags.map(([p, c]) => `    <meta property="${p}" content="${esc(c)}" />`).join('\n')}\n  </head>`)
    return html(out, 'public, max-age=0, s-maxage=300')
  } catch (err) {
    reason = 'error-' + String(err && err.message || err).replace(/[^\w .-]/g, '').slice(0, 80)
    return html(page, 'no-cache')
  }
}
