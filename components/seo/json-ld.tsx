export function JsonLd({ data, id }: { data: Record<string, unknown>; id?: string }) {
  // Escape '<' to prevent closing </script> breakout inside inline JSON-LD
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  return <script id={id} type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
}

export function upsertClientJsonLd(id: string, data: Record<string, unknown>): void {
  if (typeof document === 'undefined') return
  let el = document.getElementById(id) as HTMLScriptElement | null
  if (!el) {
    el = document.createElement('script')
    el.id = id
    el.type = 'application/ld+json'
    document.head.appendChild(el)
  }
  el.textContent = JSON.stringify(data)
}

export function updateClientMeta({
  title,
  description,
  canonicalUrl,
  image,
}: {
  title: string
  description?: string
  canonicalUrl?: string
  image?: string | null
}): void {
  if (typeof document === 'undefined') return
  document.title = title

  const setMeta = (selector: string, attr: 'name' | 'property', key: string, value: string) => {
    let el = document.querySelector(selector) as HTMLMetaElement | null
    if (!el) {
      el = document.createElement('meta')
      el.setAttribute(attr, key)
      document.head.appendChild(el)
    }
    el.setAttribute('content', value)
  }

  if (description) {
    const clean = description.slice(0, 160)
    setMeta('meta[name="description"]', 'name', 'description', clean)
    setMeta('meta[property="og:description"]', 'property', 'og:description', clean)
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', clean)
  }

  setMeta('meta[property="og:title"]', 'property', 'og:title', title)
  setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', title)

  if (image) {
    setMeta('meta[property="og:image"]', 'property', 'og:image', image)
    setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', image)
  }

  if (canonicalUrl) {
    let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null
    if (!link) {
      link = document.createElement('link')
      link.setAttribute('rel', 'canonical')
      document.head.appendChild(link)
    }
    link.setAttribute('href', canonicalUrl)
    setMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl)
  }
}
