// These labels describe a format or a broad subject more often than a useful connection.
const broadTags = new Set([
  'art', 'creative', 'creativity', 'curiosity', 'design', 'discovery', 'education', 'ideas',
  'inspiration', 'interactive', 'learning', 'nature', 'reference', 'research', 'resources',
  'science', 'stories', 'technology', 'tools', 'travel', 'utility', 'web', 'websites',
]);

function specificTags(site) {
  const tags = Array.isArray(site.tags) ? site.tags : [];
  return new Set(tags.flatMap(tag => {
    if (typeof tag !== 'string') return [];
    const key = tag.trim().replace(/\s+/g, ' ').toLowerCase();
    return key && !broadTags.has(key) ? [key] : [];
  }));
}

export function relatedSites(site, sites, limit = 3) {
  if (!site?.id || !site.url || !Array.isArray(sites) || !Number.isInteger(limit) || limit < 1) return [];
  const source = sites.find(entry => entry?.id === site.id && entry.url === site.url);
  if (!source) return [];

  const sourceTags = specificTags(source);
  if (!sourceTags.size) return [];
  const candidates = [];
  const seenIds = new Set([source.id]);
  const seenURLs = new Set([source.url]);
  const frequencies = new Map();
  for (const entry of sites) {
    if (!entry?.id || !entry.url || seenIds.has(entry.id) || seenURLs.has(entry.url)) continue;
    seenIds.add(entry.id);
    seenURLs.add(entry.url);
    const sharedTags = [...specificTags(entry)].filter(tag => sourceTags.has(tag));
    if (!sharedTags.length) continue;
    for (const tag of sharedTags) frequencies.set(tag, (frequencies.get(tag) || 0) + 1);
    candidates.push({ entry, sharedTags });
  }

  return candidates.map(({ entry, sharedTags }, index) => ({
    entry,
    index,
    sameTopic: Number(entry.category === source.category),
    // A tag that connects fewer sites is a stronger signal.
    score: sharedTags.reduce((sum, tag) => sum + 1 / Math.sqrt(frequencies.get(tag)), 0),
  })).sort((a, b) => b.score - a.score || b.sameTopic - a.sameTopic || a.index - b.index)
    .slice(0, limit).map(candidate => candidate.entry);
}
