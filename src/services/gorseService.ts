/**
 * Gorse Recommendation Engine Client Service
 * Connects Shorty Music to self-hosted Gorse RecSys (https://reco.thynxai.cloud)
 */

import { Song } from '@/types/music';

const GORSE_API_URL = process.env.EXPO_PUBLIC_GORSE_API_URL || 'https://reco.thynxai.cloud';

export type GorseFeedbackType = 'play' | 'like' | 'skip' | 'finish' | 'favorite' | 'dislike';

interface GorseItemPayload {
  ItemId: string;
  IsHidden: boolean;
  Categories: string[];
  Timestamp: string;
  Labels: string[];
  Comment: string;
}

interface GorseFeedbackPayload {
  FeedbackType: GorseFeedbackType;
  UserId: string;
  ItemId: string;
  Timestamp: string;
}

// In-memory cache for items already synced during this session to avoid redundant network calls
const syncedItemsCache = new Set<string>();

// Fast in-memory cache for resolved Song objects by ID (LRU-like cache max 500 items)
const songObjectCache = new Map<string, Song>();

// Recommendation cache (3-minute TTL)
const recCache = new Map<string, { data: string[]; timestamp: number }>();
const CACHE_TTL_MS = 3 * 60 * 1000;

export function isGorseConfigured(): boolean {
  return Boolean(GORSE_API_URL && GORSE_API_URL.startsWith('http'));
}

const GENERIC_ALBUM_NOISE_RE = /^(?:top chart|apple_music|youtube music|trending|unknown album|single)$/i;

/**
 * Normalizes an explicit song language without inventing one for untagged tracks.
 */
function extractSongLanguage(song: Song): string {
  const raw = typeof (song as any).language === 'string' ? (song as any).language.trim() : '';
  if (!raw || raw.toLowerCase() === 'unknown') {
    return '';
  }
  return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
}

/**
 * Fetches JSON with an explicit timeout so slow network conditions never stall queue seeding.
 */
async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Register or update a track in Gorse's item database with full metadata in Comment.
 * Non-blocking fire-and-forget.
 */
export async function syncSongToGorse(song: Song): Promise<void> {
  if (!isGorseConfigured() || !song?.id) return;

  const songId = String(song.id);
  songObjectCache.set(songId, song);

  if (syncedItemsCache.has(songId)) return;
  syncedItemsCache.add(songId);

  try {
    const langFormatted = extractSongLanguage(song);
    const categories: string[] = [
      'music',
      ...(langFormatted ? [langFormatted.toLowerCase()] : []),
      song.source || 'jiosaavn',
    ].filter(Boolean);

    const individualArtists = (song.artist || '')
      .split(/[,/&|]/)
      .map((a) => a.trim())
      .filter((a) => a.length > 0 && a.toLowerCase() !== 'unknown artist');

    const albumLabel =
      song.album && !GENERIC_ALBUM_NOISE_RE.test(song.album.trim()) && !/top\s*chart/i.test(song.album)
        ? song.album.trim()
        : '';

    const labels: string[] = [
      ...individualArtists,
      ...(langFormatted ? [langFormatted] : []),
      ...(albumLabel ? [albumLabel] : []),
    ];

    const songMeta = {
      id: songId,
      name: song.name,
      artist: song.artist,
      album: song.album || '',
      cover: song.cover || '',
      duration: song.duration || 0,
      streamUrl: song.streamUrl || '',
      quality: song.quality || 'Lossless',
      source: song.source || 'jiosaavn',
      language: langFormatted || undefined,
    };

    const payload: GorseItemPayload = {
      ItemId: songId,
      IsHidden: false,
      Categories: categories,
      Timestamp: new Date().toISOString(),
      Labels: labels,
      Comment: JSON.stringify(songMeta),
    };

    await fetch(`${GORSE_API_URL}/api/item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.debug('[Gorse] syncSongToGorse failed:', err);
  }
}

/**
 * Record a user interaction signal (play, like, skip, finish) to Gorse.
 * Invalidates cached recommendations for that user so upcoming refreshes reflect fresh feedback.
 */
export async function recordGorseFeedback(
  userId: string,
  song: Song,
  feedbackType: GorseFeedbackType
): Promise<void> {
  if (!isGorseConfigured() || !userId || !song?.id) return;

  const userPrefix = `rec_${userId}_`;
  for (const key of recCache.keys()) {
    if (key.startsWith(userPrefix)) {
      recCache.delete(key);
    }
  }

  // Background ensure the track exists in Gorse catalog
  syncSongToGorse(song).catch(() => {});

  try {
    const feedback: GorseFeedbackPayload[] = [
      {
        FeedbackType: feedbackType,
        UserId: String(userId),
        ItemId: String(song.id),
        Timestamp: new Date().toISOString(),
      },
    ];

    await fetch(`${GORSE_API_URL}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(feedback),
    });
  } catch (err) {
    console.debug(`[Gorse] recordFeedback (${feedbackType}) failed:`, err);
  }
}

/**
 * Fetch a Song object from Gorse by its ItemId.
 */
export async function getGorseSongById(songId: string): Promise<Song | null> {
  if (!songId) return null;

  // Check local memory cache first (instant 0ms resolution)
  if (songObjectCache.has(songId)) {
    return songObjectCache.get(songId)!;
  }

  if (!isGorseConfigured()) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${GORSE_API_URL}/api/item/${encodeURIComponent(songId)}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const item = await res.json();
    if (item && item.Comment) {
      try {
        const parsed = JSON.parse(item.Comment);
        if (parsed && parsed.name) {
          const song: Song = {
            id: parsed.id || item.ItemId,
            name: parsed.name,
            artist: parsed.artist || 'Unknown Artist',
            album: parsed.album || '',
            cover: parsed.cover || '',
            duration: parsed.duration || 0,
            streamUrl: parsed.streamUrl || '',
            quality: parsed.quality || 'Lossless',
            source: parsed.source || 'jiosaavn',
            language: parsed.language || 'Hindi',
            isRecommended: true,
            recommendReason: 'Recommended by Gorse ML ✨',
          };
          if (songObjectCache.size >= 500) {
            const firstKey = songObjectCache.keys().next().value;
            if (firstKey) songObjectCache.delete(firstKey);
          }
          songObjectCache.set(songId, song);
          return song;
        }
      } catch {
        return null;
      }
    }
    return null;
  } catch (err) {
    return null;
  }
}

/**
 * Fetch personalized recommended song IDs for a specific user from Gorse.
 * Returns [] on cold start so caller can fall back cleanly rather than mixing global popular charts.
 */
export async function getPersonalizedRecommendations(
  userId: string,
  count = 20,
  options?: { bypassCache?: boolean }
): Promise<string[]> {
  if (!isGorseConfigured() || !userId) return [];

  const cacheKey = `rec_${userId}_${count}`;
  if (!options?.bypassCache) {
    const cached = recCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.data;
    }
  }

  try {
    const ids = await fetchJsonWithTimeout<string[]>(
      `${GORSE_API_URL}/api/recommend/${encodeURIComponent(userId)}?n=${count}`,
      3000
    );
    if (Array.isArray(ids) && ids.length > 0) {
      recCache.set(cacheKey, { data: ids, timestamp: Date.now() });
      return ids;
    }

    return [];
  } catch (err) {
    console.debug('[Gorse] getPersonalizedRecommendations failed:', err);
    return [];
  }
}

/**
 * Fetch similar song IDs ("Song Radio") for an item ID.
 * Never falls back to global non-personalized popular tracks when neighbors are empty.
 */
export async function getSimilarSongIds(songId: string, count = 10): Promise<string[]> {
  if (!isGorseConfigured() || !songId) return [];

  const cacheKey = `similar_${songId}_${count}`;
  const cached = recCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const neighbors = await fetchJsonWithTimeout<Array<string | { Id?: string; id?: string }>>(
      `${GORSE_API_URL}/api/item/${encodeURIComponent(songId)}/neighbors?n=${count}`,
      2500
    );
    if (Array.isArray(neighbors) && neighbors.length > 0) {
      const ids = neighbors
        .map((n) => (typeof n === 'string' ? n : n?.Id || n?.id || ''))
        .filter((id) => Boolean(id) && id !== songId);
      if (ids.length > 0) {
        recCache.set(cacheKey, { data: ids, timestamp: Date.now() });
        return ids;
      }
    }

    return [];
  } catch (err) {
    console.debug('[Gorse] getSimilarSongIds failed:', err);
    return [];
  }
}

/**
 * High-level function: Fetch full personalized Song[] objects for a user.
 */
export async function getGorseRecommendedSongs(
  userId: string,
  count = 20,
  options?: { bypassCache?: boolean }
): Promise<Song[]> {
  const ids = await getPersonalizedRecommendations(userId, count, options);
  if (!ids || ids.length === 0) return [];

  const results = await Promise.all(ids.map((id) => getGorseSongById(id)));
  return results.filter((song): song is Song => Boolean(song?.id && song?.name));
}

/**
 * High-level function: Fetch full similar Song[] objects for Song Radio.
 * Parallel batch resolution with sub-second timeout to prevent CPU / thread stalling.
 */
export async function getGorseSimilarSongs(
  songId: string,
  count = 10
): Promise<Song[]> {
  const ids = await getSimilarSongIds(songId, count);
  if (!ids || ids.length === 0) return [];

  const results = await Promise.all(ids.map((id) => getGorseSongById(id)));
  return results.filter((song): song is Song => Boolean(song?.id && song?.name));
}
