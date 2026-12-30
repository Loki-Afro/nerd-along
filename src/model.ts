export type Point = { latitude: number; longitude: number };

export type Article = {
  id: string;
  title: string;
  extract: string;
  url: string;
  point: Point;
  language: 'en' | 'de';
};

export type Area = {
  id: string;
  name: string;
  center: Point;
  radius: number;
  interests: string[];
  articles: Article[];
  downloadedAt?: number;
  downloadedLanguage?: Article['language'];
};

export type Settings = {
  interests: string[];
  strict: boolean;
  offline: boolean;
  alerts: 'text' | 'audio' | 'quiet';
  cooldownMinutes: number;
  language: Article['language'];
  narration: { enabled: boolean; endpoint: string; model: string };
};

export type Hint = {
  id: string;
  article: Article;
  text: string;
  origin: 'live' | 'offline' | 'demo';
  narrated: boolean;
  distance: number;
  timestamp: number;
};

export const DEFAULT_SETTINGS: Settings = {
  interests: [],
  strict: false,
  offline: false,
  alerts: 'text',
  cooldownMinutes: 5,
  language: 'en',
  narration: { enabled: false, endpoint: '', model: '' },
};

export const DISCOVERY_RADIUS = 750;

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
  candidates: { article: Article; origin: Hint['origin'] }[], point: Point, settings: Settings,
  areas: Area[], seenIds: Set<string>, seenFacts: Set<string>, explore: boolean,
) {
  const area = areas.filter(item => item.interests.length && distanceBetween(item.center, point) <= item.radius)
    .sort((a, b) => a.radius - b.radius || distanceBetween(a.center, point) - distanceBetween(b.center, point))[0];
  const interests = (area?.interests ?? settings.interests).map(normalize).filter(Boolean);
  const ranked = candidates.flatMap(candidate => {
    const { article } = candidate;
    if (article.language !== settings.language || seenIds.has(article.id) || seenFacts.has(factKey(article))) return [];
    const distance = distanceBetween(article.point, point);
    if (distance > DISCOVERY_RADIUS) return [];
    const searchable = ` ${normalize(`${article.title} ${article.extract}`)} `;
    const matches = interests.filter(term => searchable.includes(` ${term} `)).length;
    if (settings.strict && interests.length > 0 && !matches) return [];
    return [{ ...candidate, distance, matches }];
  });
  const outside = explore && interests.length > 0 ? ranked.filter(item => item.matches === 0) : [];
  return (outside.length ? outside : ranked).sort((a, b) => b.matches - a.matches || a.distance - b.distance)[0];
}
