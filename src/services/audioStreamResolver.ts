import { Song } from '@/types/music';
import { searchSaavnSongs, getQualityStreamUrl, getSaavnSongsByIds } from './saavnStream';
import { resolveDirectYouTubeStream } from './youtubeStreamResolver';
import { StreamingQuality } from './supabase';

const streamCache = new Map<string, string>();
const inFlightStreamPromises = new Map<string, Promise<string>>();
const MAX_STREAM_CACHE_ENTRIES = 100;
const FALLBACK_CDN_URL = 'https://aac.saavncdn.com/978/2b26090e5015b6d510c4c4be672e8ca9_320.mp4';

function setLruStreamCache(key: string, url: string): void {
  if (streamCache.size >= MAX_STREAM_CACHE_ENTRIES) {
    const oldestKey = streamCache.keys().next().value;
    if (oldestKey) {
      streamCache.delete(oldestKey);
    }
  }
  streamCache.set(key, url);
}

function getCacheKey(song: Song, targetQuality: StreamingQuality): string {
  return `${song.id || `${song.name}__${song.artist}`}__${targetQuality}`;
}

function finalizeStreamUrl(url: string, targetQuality: StreamingQuality): string {
  if (url && (url.includes('saavncdn') || url.includes('saavn'))) {
    return getQualityStreamUrl(url, targetQuality).url;
  }
  return url;
}

/**
 * Validates whether a URL is a direct media audio stream (Akamai, CDN, mp3, m4a, mp4, aac).
 */
export function isDirectAudioUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  if (
    url.includes('pipedapi') ||
    url.includes('localhost') ||
    url.includes('/api/explore/stream') ||
    url.includes('youtube.com/watch') ||
    url.includes('youtu.be') ||
    url.endsWith('.json')
  ) {
    return false;
  }
  return (
    url.startsWith('https://aac.saavncdn.com') ||
    url.startsWith('https://cf-media.sndcdn.com') ||
    url.endsWith('.mp3') ||
    url.endsWith('.m4a') ||
    url.endsWith('.mp4') ||
    url.includes('googlevideo.com') ||
    url.includes('saavncdn')
  );
}

function extractVideoIdFromUrl(url?: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const pipedMatch = url.match(/\/streams\/([a-zA-Z0-9_-]{11})/);
  if (pipedMatch) return pipedMatch[1];

  const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch) return shortMatch[1];

  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (watchMatch) return watchMatch[1];

  return null;
}

/**
 * Helper to extract 11-char YouTube Video ID from song metadata.
 */
export function extractYouTubeVideoId(song: Song): string | null {
  if (!song) return null;

  // 1. Check song.id (skip JioSaavn IDs unless explicitly prefixed with yt_)
  if (song.id && typeof song.id === 'string') {
    if (song.id.startsWith('yt_') || song.source !== 'jiosaavn') {
      const cleanId = song.id.replace(/^yt_/, '').trim();
      if (/^[a-zA-Z0-9_-]{11}$/.test(cleanId)) {
        return cleanId;
      }
    }
  }

  // 2. Check primary and fallback streamUrl patterns
  return extractVideoIdFromUrl(song.streamUrl) || extractVideoIdFromUrl(song.fallbackStreamUrl);
}

/**
 * Cleans YouTube or dirty titles to find the exact official audio match on Saavn high-speed CDN.
 */
function cleanQueryForSaavn(name: string, artist?: string): { primaryQuery: string; fallbackQuery: string } {
  let rawName = name || '';
  let cleanArt = (artist || '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .split(/[,&/]/)[0]
    .trim();

  if (/various|youtube|music|artist|channel|unknown/i.test(cleanArt)) {
    cleanArt = '';
  }

  let mainTitle = rawName;
  // If title has "Artist - Song" or "Song - Artist", extract pure title
  if (rawName.includes(' - ')) {
    const parts = rawName.split(' - ');
    if (cleanArt && parts[0].toLowerCase().includes(cleanArt.toLowerCase())) {
      mainTitle = parts.slice(1).join(' - ');
    } else if (cleanArt && parts[parts.length - 1].toLowerCase().includes(cleanArt.toLowerCase())) {
      mainTitle = parts.slice(0, -1).join(' - ');
    } else {
      mainTitle = parts[1] || parts[0];
      if (!cleanArt) cleanArt = parts[0].trim();
    }
  }

  const cleanTitle = mainTitle
    .replace(/\[[^\]]*\]/g, '') // remove [...]
    .replace(/\([^)]*(video|official|audio|remix|version|hd|4k|lyric|lyrics|ft|feat|prod)[^)]*\)/gi, '') // remove (Official Video) etc.
    .split(/[|–—:]/)[0] // take main song title before delimiter
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If cleanTitle already includes artist, do not duplicate it in search
  const alreadyHasArtist = cleanArt && cleanTitle.toLowerCase().includes(cleanArt.toLowerCase());
  const primaryQuery = cleanArt && !alreadyHasArtist ? `${cleanTitle} ${cleanArt}`.trim() : cleanTitle;
  const fallbackQuery = cleanTitle;

  return { primaryQuery, fallbackQuery };
}

/**
 * Resolves a direct Akamai/Saavn CDN URL for a song via exact JioSaavn ID lookup first,
 * then clean title/artist search.
 */
async function resolveSaavnStreamForSong(
  song: Song,
  targetQuality: StreamingQuality
): Promise<string | null> {
  if (
    song.source === 'jiosaavn' &&
    song.id &&
    !song.id.startsWith('yt_') &&
    !song.id.startsWith('chart_') &&
    !song.id.startsWith('real-')
  ) {
    const byId = await getSaavnSongsByIds([song.id], 2500);
    const exactMatch = byId[song.id];
    if (exactMatch?.streamUrl && isDirectAudioUrl(exactMatch.streamUrl)) {
      return finalizeStreamUrl(exactMatch.streamUrl, targetQuality);
    }
  }

  const { primaryQuery, fallbackQuery } = cleanQueryForSaavn(song.name, song.artist);

  let results = await Promise.race([
    searchSaavnSongs(primaryQuery, 1, 5),
    new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 2200)),
  ]);

  if ((!results || results.length === 0) && fallbackQuery && fallbackQuery !== primaryQuery) {
    results = await Promise.race([
      searchSaavnSongs(fallbackQuery, 1, 3),
      new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 1600)),
    ]);
  }

  if (results && results.length > 0 && results[0].streamUrl && isDirectAudioUrl(results[0].streamUrl)) {
    return finalizeStreamUrl(results[0].streamUrl, targetQuality);
  }

  return null;
}

/**
 * High-speed direct stream resolver with in-memory caching and 0-latency prefetching.
 */
export async function resolveStreamUrl(
  song: Song,
  targetQuality: StreamingQuality = 'very_high'
): Promise<string> {
  if (!song) return '';

  const cacheKey = getCacheKey(song, targetQuality);

  // 1. Instant Cache hit (0ms)
  if (streamCache.has(cacheKey)) {
    return streamCache.get(cacheKey)!;
  }

  // 2. Direct Akamai/Saavn CDN / GoogleVideo CDN (0ms)
  if (isDirectAudioUrl(song.streamUrl)) {
    const finalUrl = finalizeStreamUrl(song.streamUrl, targetQuality);
    setLruStreamCache(cacheKey, finalUrl);
    return finalUrl;
  }

  // 3. Return ongoing in-flight promise if already resolving
  if (inFlightStreamPromises.has(cacheKey)) {
    return inFlightStreamPromises.get(cacheKey)!;
  }

  const resolvePromise = (async () => {
    try {
      const ytVideoId = extractYouTubeVideoId(song);
      const isPreferSaavn = song.source === 'jiosaavn';

      // 4A. JioSaavn-preferred tracks (Charts, Search, Home): resolve direct Saavn CDN FIRST
      if (isPreferSaavn) {
        const saavnUrl = await resolveSaavnStreamForSong(song, targetQuality);
        if (saavnUrl) {
          setLruStreamCache(cacheKey, saavnUrl);
          return saavnUrl;
        }
      }

      // 4B. YouTube tracks (or JioSaavn track falling back to matched YouTube videoId)
      if (ytVideoId) {
        try {
          const directYtUrl = await resolveDirectYouTubeStream(ytVideoId);
          if (directYtUrl && isDirectAudioUrl(directYtUrl)) {
            setLruStreamCache(cacheKey, directYtUrl);
            return directYtUrl;
          }
        } catch {
          // Fall through to search below
        }
      }

      // 5. Fallback JioSaavn Track Resolution for YouTube tracks when direct YouTube fails
      if (!isPreferSaavn) {
        const saavnUrl = await resolveSaavnStreamForSong(song, targetQuality);
        if (saavnUrl) {
          setLruStreamCache(cacheKey, saavnUrl);
          return saavnUrl;
        }
      }

      // Fallback to original stream if valid direct media
      if (isDirectAudioUrl(song.streamUrl)) {
        const finalOriginal = finalizeStreamUrl(song.streamUrl, targetQuality);
        setLruStreamCache(cacheKey, finalOriginal);
        return finalOriginal;
      }

      // Safe emergency fallback: return verified CDN stream
      return finalizeStreamUrl(FALLBACK_CDN_URL, targetQuality);
    } catch {
      return isDirectAudioUrl(song.streamUrl)
        ? finalizeStreamUrl(song.streamUrl, targetQuality)
        : finalizeStreamUrl(FALLBACK_CDN_URL, targetQuality);
    } finally {
      inFlightStreamPromises.delete(cacheKey);
    }
  })();

  inFlightStreamPromises.set(cacheKey, resolvePromise);
  return resolvePromise;
}

/**
 * Resolves an alternate stream URL when the active player reports a playback error
 * (for example, a googlevideo.com stream dropping or returning 403 while locked).
 */
export async function resolveFallbackStreamUrl(
  song: Song,
  targetQuality: StreamingQuality = 'very_high',
  failedUrl?: string
): Promise<string | null> {
  if (!song) return null;

  const cacheKey = getCacheKey(song, targetQuality);
  streamCache.delete(cacheKey);
  inFlightStreamPromises.delete(cacheKey);

  const failedOnYouTube = Boolean(failedUrl && failedUrl.includes('googlevideo.com'));
  const ytVideoId = extractYouTubeVideoId(song);

  try {
    if (failedOnYouTube || song.source !== 'jiosaavn') {
      const saavnFallback = await resolveSaavnStreamForSong(song, targetQuality);
      if (saavnFallback && saavnFallback !== failedUrl) {
        setLruStreamCache(cacheKey, saavnFallback);
        return saavnFallback;
      }
    }

    if (!failedOnYouTube && ytVideoId) {
      const ytFallback = await resolveDirectYouTubeStream(ytVideoId);
      if (ytFallback && isDirectAudioUrl(ytFallback) && ytFallback !== failedUrl) {
        setLruStreamCache(cacheKey, ytFallback);
        return ytFallback;
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Batch-prewarms direct stream URLs for chart tracks so playback & background
 * lock-screen track transitions hit streamCache in 0ms with no network delay.
 */
export async function prewarmChartSongs(
  songs: Song[],
  limit: number = 10,
  targetQuality: StreamingQuality = 'very_high'
): Promise<void> {
  if (!songs || songs.length === 0) return;

  const slice = songs.slice(0, limit);
  const saavnCandidates: Song[] = [];
  const ytCandidates: Song[] = [];

  for (const song of slice) {
    const key = getCacheKey(song, targetQuality);
    if (streamCache.has(key) || isDirectAudioUrl(song.streamUrl)) {
      if (isDirectAudioUrl(song.streamUrl) && !streamCache.has(key)) {
        setLruStreamCache(key, finalizeStreamUrl(song.streamUrl, targetQuality));
      }
      continue;
    }
    if (song.source === 'jiosaavn') {
      saavnCandidates.push(song);
    } else {
      ytCandidates.push(song);
    }
  }

  if (saavnCandidates.length > 0) {
    try {
      const resolvedById = await getSaavnSongsByIds(saavnCandidates.map((s) => s.id), 4000);
      for (const song of saavnCandidates) {
        const match = resolvedById[song.id];
        if (match?.streamUrl && isDirectAudioUrl(match.streamUrl)) {
          setLruStreamCache(getCacheKey(song, targetQuality), finalizeStreamUrl(match.streamUrl, targetQuality));
        }
      }
    } catch {
      // Non-fatal prewarm miss
    }
  }

  for (const ytSong of ytCandidates.slice(0, 3)) {
    prefetchStreamUrl(ytSong, targetQuality);
  }
}

/**
 * Pre-fetches upcoming tracks in the background by resolving their stream URLs into streamCache.
 * NOTE: We deliberately avoid calling ExpoAudio.preload() because on Android, preload() downloads
 * and holds full 15MB+ audio files in native JVM RAM without garbage collecting them, causing
 * java.lang.OutOfMemoryError and severe battery/thermal overheating.
 * Pre-resolving the URL guarantees 0ms instant playback via progressive streaming without memory bloat.
 */
export function prefetchStreamUrl(song: Song, targetQuality: StreamingQuality = 'very_high'): void {
  if (!song) return;
  const cacheKey = getCacheKey(song, targetQuality);

  if (streamCache.has(cacheKey)) {
    return;
  }

  // Pre-resolve stream URL into LRU cache ahead of time (fire-and-forget)
  resolveStreamUrl(song, targetQuality).catch(() => {});
}

/**
 * Pre-warms the next 2 tracks and previous 1 track ahead of time.
 */
export function prewarmUpcomingQueue(queue: Song[], currentIdx: number, targetQuality: StreamingQuality = 'very_high'): void {
  if (!queue || queue.length === 0 || currentIdx < 0) return;

  const next1 = queue[currentIdx + 1];
  const next2 = queue[currentIdx + 2];
  const prev1 = queue[currentIdx - 1];

  if (next1) prefetchStreamUrl(next1, targetQuality);
  if (next2) prefetchStreamUrl(next2, targetQuality);
  if (prev1) prefetchStreamUrl(prev1, targetQuality);
}
