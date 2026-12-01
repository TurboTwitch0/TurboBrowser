const alphabetic = new Intl.Collator('en', { sensitivity: 'base' });

export function orderSavedSites(sites, savedIds, order = 'recent') {
  if (!Array.isArray(savedIds) || savedIds.length === 0) return [];
  const byId = new Map(sites.map((site) => [site.id, site]));
  const saved = [...new Set(savedIds)].map((id) => byId.get(id)).filter(Boolean);
  if (order === 'name') {
    return saved.sort((left, right) => alphabetic.compare(left.name, right.name));
  }
  if (order === 'topic') {
    return saved.sort((left, right) => alphabetic.compare(left.category, right.category)
      || alphabetic.compare(left.name, right.name));
  }
  return saved;
}
