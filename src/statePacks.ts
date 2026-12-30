import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseAsync, openDatabaseSync, SQLiteDatabase } from 'expo-sqlite';
import { Article, cleanWikipediaIntro, DISCOVERY_RADIUS, distanceBetween, Point, validPoint } from './model';
import { germanStates, isStateCode } from './regions';
import { readStatePacks, saveStatePack, deleteStatePack } from './storage';

const release = 'https://github.com/Loki-Afro/nerd-along/releases/download/wiki-packs';
const releaseApi = 'https://api.github.com/repos/Loki-Afro/nerd-along/releases/tags/wiki-packs';
const filePattern = /^(DE-[A-Z]{2})-(en|de)-(\d{8})\.sqlite$/;
const maxPackBytes = 250_000_000;
const directory = () => new Directory(Paths.document, 'state-packs');

export type StatePack = {
  state: string;
  language: Article['language'];
  version: string;
  bytes: number;
  file: string;
};

export function packKey(state: string, language: Article['language']) { return `${state}:${language}`; }

export function formatSize(bytes: number) {
  return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export async function fetchStatePacks() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(releaseApi, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json' } });
    if (response.status === 404) return new Map<string, StatePack>();
    if (!response.ok) throw new Error('The offline pack catalog is unavailable. Try again when connected.');
    const { assets } = await response.json() as { assets: { name: string; size: number; state: string }[] };
    const catalog = new Map<string, StatePack>();
    for (const asset of assets) {
      const match = filePattern.exec(asset.name);
      if (!match || asset.state !== 'uploaded' || !isStateCode(match[1]) || !Number.isSafeInteger(asset.size)
        || asset.size <= 0 || asset.size > maxPackBytes) continue;
      const [, state, lang, version] = match;
      const language = lang as Article['language'];
      const key = packKey(state, language);
      const current = catalog.get(key);
      if (!current || current.version < version) catalog.set(key, { state, language, version, bytes: asset.size, file: asset.name });
    }
    return catalog;
  } finally { clearTimeout(timeout); }
}

let transferInProgress = false;

export async function downloadStatePack(pack: StatePack) {
  if (transferInProgress) throw new Error('A state pack is already downloading.');
  if (pack.file !== `${pack.state}-${pack.language}-${pack.version}.sqlite` || !filePattern.test(pack.file)) {
    throw new Error('Invalid pack filename.');
  }
  const folder = directory();
  folder.create({ idempotent: true, intermediates: true });
  const partial = new File(folder, `${pack.file}.part`);
  const destination = new File(folder, pack.file);
  const old = readStatePacks().find(item => item.state === pack.state && item.language === pack.language);
  if (old?.version === pack.version && destination.size === pack.bytes) return;
  transferInProgress = true;
  try {
    await File.downloadFileAsync(`${release}/${pack.file}`, partial, { idempotent: true });
    if (partial.size !== pack.bytes) throw new Error('The downloaded file size does not match the catalog.');
    const db = await openDatabaseAsync(partial.name, { useNewConnection: true }, folder.uri);
    try {
      await db.execAsync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
      const info = await db.getFirstAsync<{ state: string; language: string; version: string; format: number }>(
        'SELECT state, language, version, format FROM pack_info',
      );
      const article = await db.getFirstAsync<{ page_id: number }>('SELECT page_id, title, lead, lat, lon FROM articles LIMIT 1');
      if (!info || info.state !== pack.state || info.language !== pack.language || info.version !== pack.version
        || info.format !== 1 || !article) throw new Error('The downloaded state pack is invalid.');
    } finally { await db.closeAsync(); }
    partial.moveSync(destination, { overwrite: true });
    saveStatePack(pack);
    if (old && old.file !== pack.file) removePackFile(old);
  } finally {
    try {
      const staging = new File(folder, `${pack.file}.part`);
      if (staging.exists) staging.delete();
    } finally { transferInProgress = false; }
  }
}

function removePackFile(pack: StatePack) {
  const file = new File(directory(), pack.file);
  if (file.exists) file.delete();
}

export function removeStatePack(pack: StatePack) {
  removePackFile(pack);
  deleteStatePack(pack);
}

export function installedStatePacks() {
  return readStatePacks().filter(pack => new File(directory(), pack.file).exists);
}

export function nearbyPackArticles(point: Point, language: Article['language']) {
  if (!validPoint(point) || point.latitude < 46 || point.latitude > 56 || point.longitude < 4 || point.longitude > 17) return [];
  const lat = DISCOVERY_RADIUS / 110_000;
  const lon = lat / Math.cos(point.latitude * Math.PI / 180);
  const left = point.longitude - lon, right = point.longitude + lon;
  const bottom = point.latitude - lat, top = point.latitude + lat;
  const compatible = germanStates.filter(({ bounds: [west, south, east, north] }) =>
    left <= east && right >= west && bottom <= north && top >= south);
  return installedStatePacks().filter(pack => pack.language === language && compatible.some(state => state.code === pack.state))
    .flatMap(pack => {
      let db: SQLiteDatabase | undefined;
      try {
        db = openDatabaseSync(pack.file, { useNewConnection: true }, directory().uri);
        db.execSync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
        return db.getAllSync<{ page_id: number; title: string; lead: string; lat: number; lon: number }>(`
          SELECT page_id, title, lead, lat, lon FROM articles
          WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
          ORDER BY (lat - ?) * (lat - ?) + (lon - ?) * (lon - ?) * 0.4 LIMIT 150
        `, bottom, top, left, right, point.latitude, point.latitude, point.longitude, point.longitude)
          .map(({ page_id, title, lead, lat: latitude, lon: longitude }): Article => ({
            id: `${language}:${page_id}`, title, extract: cleanWikipediaIntro(lead), point: { latitude, longitude }, language,
            url: `https://${language}.wikipedia.org/?curid=${page_id}`,
          })).filter(article => article.extract && distanceBetween(point, article.point) <= DISCOVERY_RADIUS);
      } catch {
        return [];
      } finally { db?.closeSync(); }
    });
}
