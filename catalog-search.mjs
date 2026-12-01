// Search the bundled catalog without sending queries to any service.
export const catalogTopics = Object.freeze(['All', 'Design', 'Technology', 'Learning', 'Culture', 'Tools', 'Nature']);
const apostrophes = /['\u2018\u2019\u02BC]/g;

function searchWords(value) {
  return value.normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(apostrophes, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
}

function singular(word) {
  if (word.length < 4) return word;
  if (/[^aeiou]ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/(?:ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2);
  if (/[^siu]s$/.test(word)) return word.slice(0, -1);
  return word;
}

// Allow a single insertion, deletion, substitution, or adjacent transposition.
function isOneTypo(word, term) {
  if (term.length < 5 || word[0] !== term[0] || Math.abs(word.length - term.length) > 1) return false;
  const [shorter, longer] = word.length < term.length ? [word, term] : [term, word];
  let firstDifference = 0;
  while (firstDifference < shorter.length && shorter[firstDifference] === longer[firstDifference]) {
    firstDifference++;
  }
  if (shorter.length !== longer.length) return shorter.slice(firstDifference) === longer.slice(firstDifference + 1);
  if (firstDifference === shorter.length) return false;
  if (shorter.slice(firstDifference + 1) === longer.slice(firstDifference + 1)) return true;
  return shorter[firstDifference] === longer[firstDifference + 1]
    && shorter[firstDifference + 1] === longer[firstDifference]
    && shorter.slice(firstDifference + 2) === longer.slice(firstDifference + 2);
}

function siteFields(site) {
  return [
    {value: site.name, weight: 22, typo: true},
    {value: site.domain, weight: 18, typo: true},
    ...site.tags.map(value => ({value, weight: 13, typo: true})),
    {value: site.category, weight: 9},
    {value: site.description, weight: 6}
  ].map(field => {
    const words = searchWords(field.value);
    const separated = field.value.replace(apostrophes, ' ');
    const aliases = separated === field.value ? [] : searchWords(separated).filter(word => word.length >= 3);
    return {...field, words: [...new Set([...words, ...aliases])], phrase: words.join(' '), compact: words.join('')};
  });
}

function matchStrength(word, term) {
  if (word === term) return 1;
  if (singular(word) === singular(term)) return .82;
  if (term.length >= 3 && word.startsWith(term)) return .5;
  return 0;
}

function scoreSite(fields, phrase, terms, allowTypo) {
  const title = fields[0];
  const domain = fields[1];
  if (phrase === title.phrase) return 1000;
  if (phrase === domain.phrase) return 950;
  if (phrase === title.compact) return 900;

  let score = 0;
  let usedTypo = false;
  for (const term of terms) {
    let best = 0;
    let typoScore = 0;
    for (const field of fields) {
      for (const word of field.words) {
        const strength = matchStrength(word, term);
        best = Math.max(best, strength * field.weight);
        if (!strength && allowTypo && field.typo && isOneTypo(word, term)) {
          typoScore = Math.max(typoScore, field.weight / 4);
        }
      }
    }
    if (best) {
      score += best;
      continue;
    }
    if (!typoScore || usedTypo) return 0;
    score += typoScore;
    usedTypo = true;
  }

  // Contiguous matches beat the same words scattered across different fields.
  if (terms.length > 1) {
    const boundedPhrase = ` ${phrase} `;
    score += Math.max(0, ...fields.map(field =>
      ` ${field.phrase} `.includes(boundedPhrase) ? field.weight : 0));
  }
  return score;
}

export function rankCatalog(sites, query = '', topic = 'All') {
  const candidates = topic === 'All' ? [...sites] : sites.filter(site => site.category === topic);
  if (!query.trim()) return candidates;
  const words = searchWords(query);
  if (!words.length) return [];

  const phrase = words.join(' ');
  const terms = [...new Set(words)];
  const indexed = candidates.map((site, index) => ({site, index, fields: siteFields(site)}));
  const findMatches = allowTypo => indexed
    .map(entry => ({...entry, score: scoreSite(entry.fields, phrase, terms, allowTypo)}))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.site);

  const matches = findMatches(false);
  return matches.length ? matches : findMatches(true);
}
