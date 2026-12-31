export type Point = { latitude: number; longitude: number };

export type Article = {
  id: string;
  title: string;
  extract: string;
  url: string;
  point: Point;
  language: 'en' | 'de';
};

export type Settings = {
  alerts: 'text' | 'audio' | 'quiet';
  cooldownMinutes: number;
  discoveryRadius: number;
  snoozeMinutes: number;
  language: Article['language'];
  narration: { enabled: boolean; endpoint: string; model: string; interests: string[]; articleTextConsent: boolean };
};

export type Hint = {
  id: string;
  article: Article;
  text: string;
  origin: 'live' | 'offline' | 'demo';
  narrated: boolean;
  distance: number | null;
  timestamp: number;
  readAt?: number | null;
};

export const DEFAULT_SETTINGS: Settings = {
  alerts: 'text',
  cooldownMinutes: 5,
  discoveryRadius: 500,
  snoozeMinutes: 15,
  language: 'en',
  narration: { enabled: false, endpoint: '', model: '', interests: [], articleTextConsent: false },
};

export const DISCOVERY_RADIUS = DEFAULT_SETTINGS.discoveryRadius;

export function distanceBetween(a: Point, b: Point) {
  const radians = (value: number) => value * Math.PI / 180;
  const latitude = radians(b.latitude - a.latitude);
  const longitude = radians(b.longitude - a.longitude);
  const haversine = Math.sin(latitude / 2) ** 2 + Math.cos(radians(a.latitude))
    * Math.cos(radians(b.latitude)) * Math.sin(longitude / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function validPoint(point: Point) {
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

export function parseInterests(input: string) {
  return [...new Set(input.split(',').map(value => value.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}

export function normalize(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const compassDegrees = String.raw`[0-9]{1,3}(?:[.,][0-9]+)?\s*°(?:\s*[0-9]{1,2}\s*['′](?:\s*[0-9]{1,2}(?:[.,][0-9]+)?\s*["″])?)?\s*`;
const compassPair = String.raw`${compassDegrees}[NS][\s,;]+${compassDegrees}[EOW]`;
const decimal = String.raw`[+-]?[0-9]{1,3}\.[0-9]+`;
const slash = String.raw`[\s\uFEFF]*/[\s\uFEFF]*`;
// Wikipedia can prepend a German coordinate label or append duplicate English coordinate formats.
const introCoordinates = new RegExp(
  String.raw`^(?:[0-9+.,;\s-]*(?:Koordinaten|Coordinates):\s*)?`
  + String.raw`${compassPair}(?=${slash}|\s|$)`
  + String.raw`(?:${slash}${compassPair})?(?:${slash}${decimal}\s*;\s*${decimal}(?=\s|$))?\s*`,
);

export function cleanWikipediaIntro(value: string) {
  // CirrusSearch can prefix article text with markers such as i16i16i18 or i7 i11 i13.
  return value.trimStart()
    .replace(/^(?:i[0-9]{1,3}\s*)*i[0-9]{1,3}(?:\s+|$)/, '')
    .replace(introCoordinates, '');
}

export function excerpt(value: string, limit = 430) {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const prefix = clean.slice(0, limit);
  const sentenceEnd = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '));
  if (sentenceEnd >= limit / 2) return prefix.slice(0, sentenceEnd + 1);
  const wordEnd = prefix.lastIndexOf(' ');
  return `${wordEnd > 0 ? prefix.slice(0, wordEnd) : prefix}…`;
}

export function factKey(article: Article) {
  return normalize(excerpt(article.extract, 180)) || normalize(article.title);
}

export function selectArticle(
  candidates: Article[], point: Point, language: Article['language'], seenIds: Set<string>, seenFacts: Set<string>,
  radius = DISCOVERY_RADIUS,
) {
  let closest: { article: Article; distance: number } | undefined;
  for (const article of candidates) {
    if (article.language !== language || seenIds.has(article.id) || seenFacts.has(factKey(article))) continue;
    const distance = distanceBetween(article.point, point);
    if (distance <= radius && (!closest || distance < closest.distance)) closest = { article, distance };
  }
  return closest;
}
