/** Friendly web address for a property: "Uga Ulagalla" → "ulagalla", "The Bay" → "bay", "Head Office" → "head-office".
 *  Keep in step with api/event-meta.js. */
export function propertySlug(name: string) {
  return name.toLowerCase().replace(/^(uga|the)\s+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

/** Find a property by its friendly address or its code (e.g. "riva", "uga-riva" or "RIVA"). */
export function findProperty<T extends { code: string; name: string }>(list: T[] | undefined, key: string | undefined) {
  if (!list || !key) return undefined
  const k = key.toLowerCase(), short = k.replace(/^(uga|the)-/, '')
  return list.find((p) => propertySlug(p.name) === short || p.code.toLowerCase() === k)
}
