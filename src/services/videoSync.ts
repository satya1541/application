import type { VideoPlayer } from 'expo-video';

export interface VideoSyncState {
  lastRateChangeAt: number;
  lastSeekAt: number;
}

const SYNC_SETTLE_TOLERANCE_SEC = 0.12;
const SYNC_TRIGGER_THRESHOLD_SEC = 0.35;
const SYNC_MEDIUM_THRESHOLD_SEC = 0.85;
const SYNC_HARD_SNAP_THRESHOLD_SEC = 2.0;
const RATE_CHANGE_COOLDOWN_MS = 1200;
const HARD_SEEK_COOLDOWN_MS = 2000;

/**
 * Gently synchronizes a muted video player to a master audio timestamp using
 * hysteresis deadzones and cooldowns so ExoPlayer never thrashes playbackRate.
 */
export function syncVideoPlayerToAudio(
  player: VideoPlayer,
  audioTime: number,
  state: VideoSyncState
): void {
  const videoTime = player.currentTime;
  if (typeof videoTime !== 'number' || isNaN(videoTime) || videoTime < 0) return;
  if (typeof audioTime !== 'number' || isNaN(audioTime) || audioTime < 0) return;

  const now = Date.now();
  const drift = audioTime - videoTime; // positive: video lagging behind audio
  const absDrift = Math.abs(drift);

  // 1. Major desync (> 2.0s): hard-snap to audio position (with cooldown)
  if (absDrift > SYNC_HARD_SNAP_THRESHOLD_SEC) {
    if (now - state.lastSeekAt < HARD_SEEK_COOLDOWN_MS) return;
    if (player.status === 'readyToPlay') {
      player.currentTime = audioTime;
      state.lastSeekAt = now;
      if (player.playbackRate !== 1.0) {
        player.playbackRate = 1.0;
        state.lastRateChangeAt = now;
      }
    }
    return;
  }

  // 2. Settled within inner deadzone: smoothly return to normal 1.0x speed
  if (absDrift <= SYNC_SETTLE_TOLERANCE_SEC) {
    if (player.playbackRate !== 1.0) {
      player.playbackRate = 1.0;
      state.lastRateChangeAt = now;
    }
    return;
  }

  // 3. Hysteresis band [0.12s, 0.35s]: keep current playbackRate to avoid jitter
  if (absDrift <= SYNC_TRIGGER_THRESHOLD_SEC) {
    return;
  }

  // 4. Outside trigger threshold: gently catch up or slow down with cooldown
  if (now - state.lastRateChangeAt < RATE_CHANGE_COOLDOWN_MS) {
    return;
  }

  const targetRate =
    drift > 0
      ? absDrift > SYNC_MEDIUM_THRESHOLD_SEC
        ? 1.2
        : 1.06
      : absDrift > SYNC_MEDIUM_THRESHOLD_SEC
      ? 0.8
      : 0.94;

  if (player.playbackRate !== targetRate) {
    player.playbackRate = targetRate;
    state.lastRateChangeAt = now;
  }
}
