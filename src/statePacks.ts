import { Directory, File, Paths } from 'expo-file-system';
import { openDatabaseAsync, openDatabaseSync, SQLiteDatabase } from 'expo-sqlite';
import * as Notifications from 'expo-notifications';
import { Article, cleanWikipediaIntro, DISCOVERY_RADIUS, distanceBetween, Point, validPoint } from './model';
import { germanStates, isStateCode } from './regions';
import { readStatePacks, saveStatePack, deleteStatePack } from './storage';

const release = 'https://github.com/Loki-Afro/nerd-along/releases/download/wiki-packs';
const releaseApi = 'https://api.github.com/repos/Loki-Afro/nerd-along/releases/tags/wiki-packs';
const filePattern = /^(DE-[A-Z]{2})-(en|de)-(\d{8})(-full)?\.sqlite$/;
const maxPackBytes = 2_000_000_000;
const directory = () => new Directory(Paths.document, 'state-packs');

export type StatePack = {
  state: string;
  language: Article['language'];
  version: string;
  bytes: number;
  file: string;
  format?: 2;
};

export function packKey(state: string, language: Article['language']) { return `${state}:${language}`; }

export function isPackUpdate(candidate: StatePack, installed: StatePack) {
  const format = candidate.format ?? 1;
  const installedFormat = installed.format ?? 1;
  return format > installedFormat || (format === installedFormat && candidate.version > installed.version);
}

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
      const [, state, lang, version, full] = match;
      const language = lang as Article['language'];
      const key = packKey(state, language);
      const current = catalog.get(key);
      const pack: StatePack = { state, language, version, bytes: asset.size, file: asset.name, format: full ? 2 : undefined };
      if (!current || isPackUpdate(pack, current)) catalog.set(key, pack);
    }
    return catalog;
  } finally { clearTimeout(timeout); }
}

let transferInProgress = false;

export async function downloadStatePack(pack: StatePack) {
  if (transferInProgress) throw new Error('A state pack is already downloading.');
  const suffix = pack.format === 2 ? '-full' : '';
  if (pack.file !== `${pack.state}-${pack.language}-${pack.version}${suffix}.sqlite` || !filePattern.test(pack.file)) {
    throw new Error('Invalid pack filename.');
  }
  const folder = directory();
  folder.create({ idempotent: true, intermediates: true });
  const partial = new File(folder, `${pack.file}.part`);
  const destination = new File(folder, pack.file);
  const old = readStatePacks().find(item => item.state === pack.state && item.language === pack.language);
  if (old?.file === pack.file && destination.size === pack.bytes) return;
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
      const body = pack.format === 2 ? await db.getFirstAsync<{ page_id: number }>(
        'SELECT page_id FROM article_text WHERE page_id = ? AND length(body) > 0', article?.page_id ?? -1,
      ) : null;
      if (!info || info.state !== pack.state || info.language !== pack.language || info.version !== pack.version
        || info.format !== (pack.format ?? 1) || !article || (pack.format === 2 && !body)) {
        throw new Error('The downloaded state pack is invalid.');
      }
    } finally { await db.closeAsync(); }
    partial.moveSync(destination, { overwrite: true });
    saveStatePack(pack);
    await Notifications.dismissNotificationAsync(`download-${pack.state}-${pack.language}`).catch(() => undefined);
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

type Bounds = [west: number, south: number, east: number, north: number];
type PackLocation = { page_id: number; title: string; lat: number; lon: number };
export type PackPin = Omit<Article, 'extract'>;

function packPin(row: PackLocation, language: Article['language']): PackPin {
  return {
    id: `${language}:${row.page_id}`, title: row.title, point: { latitude: row.lat, longitude: row.lon }, language,
    url: `https://${language}.wikipedia.org/?curid=${row.page_id}`,
  };
}

function packsInBounds([west, south, east, north]: Bounds, language: Article['language'], installed: StatePack[]) {
  const states = germanStates.filter(({ bounds: [left, bottom, right, top] }) => south <= top && north >= bottom
    && (west <= east ? west <= right && east >= left : west <= right || east >= left));
  return installed.filter(pack => pack.language === language && states.some(state => state.code === pack.state));
}

async function openPack(pack: StatePack) {
  const db = await openDatabaseAsync(pack.file, { useNewConnection: true }, directory().uri);
  try {
    await db.execAsync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
    return db;
  } catch (error) {
    await db.closeAsync();
    throw error;
  }
}

export async function visiblePackPins(bounds: Bounds, language: Article['language'], installed: StatePack[]) {
  const [west, south, east, north] = bounds;
  if (!bounds.every(Number.isFinite) || south > north) return [];
  const rows = await Promise.all(packsInBounds(bounds, language, installed).map(async pack => {
    const db = await openPack(pack);
    try {
      const longitude = west <= east ? 'lon BETWEEN ? AND ?' : '(lon >= ? OR lon <= ?)';
      return await db.getAllAsync<PackLocation>(
        `SELECT page_id, title, lat, lon FROM articles WHERE lat BETWEEN ? AND ? AND ${longitude}`,
        south, north, west, east,
      );
    } finally { await db.closeAsync(); }
  }));
  return rows.flat().map(row => packPin(row, language));
}

export async function readPackText(article: PackPin, full: boolean) {
  const { latitude, longitude } = article.point;
  const id = Number(article.id.split(':')[1]);
  if (!Number.isSafeInteger(id) || id <= 0 || !validPoint(article.point)) return undefined;
  // A newer pack can contain the same page ID with slightly different coordinates.
  const installed = installedStatePacks().filter(pack => pack.language === article.language && (!full || pack.format === 2));
  const nearby = packsInBounds([longitude, latitude, longitude, latitude], article.language, installed);
  const remaining = installed.filter(pack => !nearby.includes(pack));
  for (const pack of [...nearby, ...remaining]) {
    const db = await openPack(pack);
    try {
      const row = await db.getFirstAsync<{ text: string }>(full
        ? 'SELECT body AS text FROM article_text WHERE page_id = ?'
        : 'SELECT lead AS text FROM articles WHERE page_id = ?', id);
      if (row?.text) return cleanWikipediaIntro(row.text);
    } finally { await db.closeAsync(); }
  }
}

export function nearbyPackArticles(point: Point, language: Article['language'], radius = DISCOVERY_RADIUS) {
  if (!validPoint(point) || point.latitude < 46 || point.latitude > 56 || point.longitude < 4 || point.longitude > 17) return [];
  const lat = radius / 110_000;
  const lon = lat / Math.cos(point.latitude * Math.PI / 180);
  const left = point.longitude - lon, right = point.longitude + lon;
  const bottom = point.latitude - lat, top = point.latitude + lat;
  return packsInBounds([left, bottom, right, top], language, installedStatePacks())
    .flatMap(pack => {
      let db: SQLiteDatabase | undefined;
      try {
        db = openDatabaseSync(pack.file, { useNewConnection: true }, directory().uri);
        db.execSync('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
        return db.getAllSync<PackLocation & { lead: string }>(`
          SELECT page_id, title, lead, lat, lon FROM articles
          WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?
          ORDER BY (lat - ?) * (lat - ?) + (lon - ?) * (lon - ?) * 0.4 LIMIT 150
        `, bottom, top, left, right, point.latitude, point.latitude, point.longitude, point.longitude)
          .map(row => ({ ...packPin(row, language), extract: cleanWikipediaIntro(row.lead) }))
          .filter(article => article.extract && distanceBetween(point, article.point) <= radius);
      } catch {
        return [];
      } finally { db?.closeSync(); }
    });
}
