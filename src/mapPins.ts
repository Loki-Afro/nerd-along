import { Article, DISCOVERY_RADIUS, distanceBetween, Hint, Point } from './model';

export type MapPin = { article: Article; origin: 'live' | 'offline'; seen?: Hint };

export function mergeMapPins(point: Point, downloaded: Article[], live: Article[], seen: Hint[]) {
  const pins = new Map<string, MapPin>();
  for (const article of live) pins.set(article.id, { article, origin: 'live' });
  for (const article of downloaded) pins.set(article.id, { article, origin: 'offline' });
  for (const hint of seen) {
    if (hint.origin !== 'demo') pins.set(hint.article.id, { article: hint.article, origin: hint.origin, seen: hint });
  }
  return [...pins.values()].filter(pin => distanceBetween(point, pin.article.point) <= DISCOVERY_RADIUS);
}
