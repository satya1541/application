import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  Platform,
  Animated,
  PanResponder,
  Easing,
  BackHandler,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image as ExpoImage } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Slider from '@react-native-community/slider';
import { Ionicons } from '@expo/vector-icons';
import { useAudio, useAudioProgress } from '@/contexts/AudioContext';
import { SourceBadge } from '../common/SourceBadge';
import { LyricsView } from './LyricsView';
import { VideoCanvasView } from './VideoCanvasView';
import { Deck3DCarousel } from '../explore/Deck3DCarousel';
import { QueueModal } from '../explore/QueueModal';
import { OfflineBanner } from '../common/OfflineBanner';
import { AmbientPlayerBackground, getPaletteForSong } from './AmbientPlayerBackground';
import { getHighResCoverArt } from '@/services/imageUtils';
import { registerPlayerSheetListeners } from '@/services/playerSheetController';
import {
  resolveDirectYouTubeVideoDetails,
  getCachedDirectYouTubeVideoDetails,
} from '@/services/youtubeStreamResolver';
import { lockPortraitAsync } from '@/services/orientationManager';
import { GLASS_THEME } from '@/constants/glassTheme';
import { useResponsive } from '@/hooks/useResponsive';

const { width, height } = Dimensions.get('window');

const formatTime = (seconds: number) => {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
};

interface PlayerScrubberProps {
  primaryColor: string;
  seekTo: (seconds: number) => Promise<void>;
}

/**
 * Isolated Scrubber component that subscribes to useAudioProgress().
 * Only this tiny scrubber re-renders every 500ms — preventing FullPlayerModal,
 * Deck3DCarousel, and AmbientPlayerBackground from re-rendering during playback!
 */
const PlayerScrubber: React.FC<PlayerScrubberProps> = React.memo(({ primaryColor, seekTo }) => {
  const { position, duration } = useAudioProgress();
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState<number | null>(null);
  const seekTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
    };
  }, []);

  const handleSlidingStart = (value: number) => {
    if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
    setIsSeeking(true);
    setSeekValue(value);
  };

  const handleValueChange = (value: number) => {
    setSeekValue(value);
  };

  const handleSlidingComplete = async (value: number) => {
    setSeekValue(value);
    try {
      await seekTo(value);
    } catch {}
    if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
    seekTimeoutRef.current = setTimeout(() => {
      setIsSeeking(false);
      setSeekValue(null);
    }, 400);
  };

  const displayPosition = isSeeking && seekValue !== null ? seekValue : position;

  return (
    <View style={styles.scrubberContainer}>
      <Slider
        style={styles.slider}
        minimumValue={0}
        maximumValue={duration > 0 ? duration : 100}
        value={displayPosition}
        onSlidingStart={handleSlidingStart}
        onValueChange={handleValueChange}
        onSlidingComplete={handleSlidingComplete}
        minimumTrackTintColor="#ffffff"
        maximumTrackTintColor="rgba(255, 255, 255, 0.18)"
        thumbTintColor="#ffffff"
      />
      <View style={styles.timeRow}>
        <Text style={styles.timeText}>{formatTime(displayPosition)}</Text>
        <Text style={styles.timeText}>{formatTime(duration)}</Text>
      </View>
    </View>
  );
});

export const FullPlayerModal: React.FC = () => {
  const {
    currentSong,
    isPlaying,
    isLoading,
    togglePlay,
    nextSong,
    prevSong,
    seekTo,
    shuffle,
    toggleShuffle,
    repeatMode,
    toggleRepeat,
    toggleLike,
    isLiked,
    closeFullPlayer,
    queue,
    history,
    playSong,
  } = useAudio();

  const [showLyrics, setShowLyrics] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [canvasVideoUrl, setCanvasVideoUrl] = useState<string | null>(() => {
    const cached = getCachedDirectYouTubeVideoDetails(currentSong?.id);
    return cached?.url || null;
  });
  const [videoQualityBadge, setVideoQualityBadge] = useState<string>(() => {
    const cached = getCachedDirectYouTubeVideoDetails(currentSong?.id);
    return cached?.badge || (__DEV__ ? '720p60' : '1080p');
  });
  const [videoResolveFailed, setVideoResolveFailed] = useState<boolean>(false);
  const [visible, setVisible] = useState(false);

  // Sync from cache immediately on song change (0ms if pre-resolved)
  useEffect(() => {
    const cached = getCachedDirectYouTubeVideoDetails(currentSong?.id);
    setCanvasVideoUrl(cached?.url || null);
    setVideoQualityBadge(cached?.badge || (__DEV__ ? '720p60' : '1080p'));
    setVideoResolveFailed(false);
  }, [currentSong?.id, currentSong?.source]);

  // Resolve direct YouTube video stream when Full Player is visible on an Opus/YouTube track
  useEffect(() => {
    if (!visible) return;
    let isMounted = true;

    const isYouTube = currentSong?.source === 'youtube' || currentSong?.id?.startsWith('yt_');
    if (isYouTube && currentSong?.id && !canvasVideoUrl && !videoResolveFailed) {
      resolveDirectYouTubeVideoDetails(currentSong.id)
        .then((details) => {
          if (!isMounted) return;
          if (details?.url) {
            setCanvasVideoUrl(details.url);
            setVideoQualityBadge(details.badge);
          } else {
            setVideoResolveFailed(true);
          }
        })
        .catch(() => {
          if (isMounted) setVideoResolveFailed(true);
        });
    }

    return () => {
      isMounted = false;
    };
  }, [visible, currentSong?.id, currentSong?.source, canvasVideoUrl, videoResolveFailed]);

  const isLossless = currentSong?.quality === 'Lossless' || currentSong?.source === 'jiosaavn';
  const isYouTubeTrack = Boolean(currentSong?.source === 'youtube' || currentSong?.id?.startsWith('yt_'));
  const shouldPlayOpusVideo =
    visible && !showLyrics && !isLossless && isYouTubeTrack && !videoResolveFailed;

  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isTablet, isLandscape } = useResponsive();
  const isTabletLandscape = isTablet && isLandscape;
  const screenHeight = windowHeight || height || 800;

  // Vertical drag & glide animation for instant modal opening & swipe-down collapse
  const translateY = useRef(new Animated.Value(screenHeight)).current;
  const isClosingRef = useRef(false);
  const isOpenRef = useRef(false);
  const prevVisibleRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const showLyricsRef = useRef(showLyrics);
  showLyricsRef.current = showLyrics;

  const runOpenSpring = () => {
    if (!isOpenRef.current || isClosingRef.current) return;
    translateY.stopAnimation();
    Animated.spring(translateY, {
      toValue: 0,
      tension: 140,
      friction: 12,
      velocity: -3.5,
      useNativeDriver: true,
    }).start();
  };

  useLayoutEffect(() => {
    let rafId: number | null = null;
    if (visible && !prevVisibleRef.current) {
      translateY.setValue(screenHeight);
      rafId = requestAnimationFrame(() => {
        runOpenSpring();
      });
    }
    prevVisibleRef.current = visible;
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [visible, screenHeight]);

  const animateOpen = () => {
    isClosingRef.current = false;
    isOpenRef.current = true;
    if (visibleRef.current) {
      runOpenSpring();
    } else {
      setVisible(true);
    }
  };

  const animateClose = (velocity?: number) => {
    if (isClosingRef.current || !isOpenRef.current) return;
    isClosingRef.current = true;
    isOpenRef.current = false;
    translateY.stopAnimation();

    // Preserve the user's release finger velocity for realistic momentum physics
    const initialVelocity =
      typeof velocity === 'number' && velocity > 0
        ? Math.max(velocity * 1.3, 1.5)
        : 1.5;

    Animated.spring(translateY, {
      toValue: screenHeight,
      tension: 80,
      friction: 12,
      velocity: initialVelocity,
      useNativeDriver: true,
    }).start(({ finished }) => {
      // If interrupted by animateOpen(), do not hide or reset the modal
      if (!finished || isOpenRef.current) {
        isClosingRef.current = false;
        return;
      }
      lockPortraitAsync();
      closeFullPlayer();
      setVisible(false);
      isClosingRef.current = false;
    });
  };

  // Register with zero-latency global controller for instant 0ms touch-down response
  useEffect(() => {
    const unregister = registerPlayerSheetListeners(
      () => animateOpen(),
      (vel) => animateClose(vel)
    );
    return unregister;
  }, [screenHeight]);

  // Handle hardware / gesture back button on Android
  useEffect(() => {
    if (!visible) return;
    const backAction = () => {
      animateClose(1.5);
      return true;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => {
      backHandler.remove();
    };
  }, [visible]);

  const collapseToMiniPlayer = () => {
    if (!isOpenRef.current || isClosingRef.current) return;
    animateClose(1.5);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: (evt) => {
        // If lyrics view is active, allow lyrics scrollview to receive gestures unless dragged from top header area
        if (showLyricsRef.current && evt.nativeEvent.pageY > 140) return false;
        // Claim touch-down responder on all non-touchable surfaces (artwork, background, empty space, titles)
        return true;
      },
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: (evt, gestureState) => {
        // If lyrics view is active, allow lyrics scrollview to receive gestures unless dragged from top header area
        if (showLyricsRef.current && evt.nativeEvent.pageY > 140) return false;
        // Trigger on any downward swipe anywhere across the full player (supports diagonal thumb arcs)
        return gestureState.dy > 3 && gestureState.dy > Math.abs(gestureState.dx) * 0.3;
      },
      onMoveShouldSetPanResponderCapture: (evt, gestureState) => {
        if (showLyricsRef.current && evt.nativeEvent.pageY > 140) return false;
        return gestureState.dy > 3 && gestureState.dy > Math.abs(gestureState.dx) * 0.3;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        translateY.stopAnimation();
      },
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          translateY.setValue(gestureState.dy);
        } else {
          // Elastic resistance when dragging upwards
          translateY.setValue(gestureState.dy * 0.18);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        // Effortless flick or downward drag past 20px threshold initiates momentum glide to MiniPlayer
        if (gestureState.dy > 20 || gestureState.vy > 0.08) {
          animateClose(gestureState.vy);
        } else {
          // Snap back up to full screen
          Animated.spring(translateY, {
            toValue: 0,
            friction: 9,
            tension: 70,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: (_, gestureState) => {
        if (gestureState && (gestureState.dy > 20 || gestureState.vy > 0.08)) {
          animateClose(gestureState.vy);
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            friction: 9,
            tension: 70,
            useNativeDriver: true,
          }).start();
        }
      },
    })
  ).current;

  const liked = currentSong ? isLiked(currentSong.id) : false;
  const palette = currentSong
    ? getPaletteForSong(currentSong.id, currentSong.cover, currentSong.gradientColors)
    : { primary: '#ffffff', secondary: 'rgba(255,255,255,0.4)', tertiary: '#ffffff', base: '#07070a' };

  const currentIdx = currentSong ? queue.findIndex((s) => s.id === currentSong.id) : -1;
  const upcomingQueue = currentIdx !== -1 ? queue.slice(currentIdx + 1) : [];

  const scale = translateY.interpolate({
    inputRange: [0, screenHeight * 0.6, screenHeight],
    outputRange: [1, 0.94, 0.86],
    extrapolate: 'clamp',
  });

  const backdropOpacity = translateY.interpolate({
    inputRange: [0, screenHeight * 0.6, screenHeight],
    outputRange: [1, 0.6, 0],
    extrapolate: 'clamp',
  });

  // PERFORMANCE: Fully unmount heavy GPU animations when the modal is hidden.
  // This prevents 3 blurred image orbs + infinite animation loops from consuming
  // GPU cycles and generating device heat when the player is collapsed.
  if (!visible && !isClosingRef.current) return null;

  const songMetaRow = (
    <View style={[styles.metaRow, shouldPlayOpusVideo && styles.metaRowOnVideo]}>
      <View style={styles.titleWrapper}>
        <Text style={styles.songTitle} numberOfLines={1}>
          {currentSong?.name || ''}
        </Text>
        <View style={styles.artistSourceRow}>
          <Text style={styles.artistName} numberOfLines={1}>
            {currentSong?.artist || ''}
          </Text>
          {currentSong?.source && (
            <SourceBadge
              source={currentSong.source}
              quality={currentSong.quality}
              size="medium"
            />
          )}
        </View>
      </View>

      <TouchableOpacity
        onPress={() => currentSong && toggleLike(currentSong.id)}
        style={styles.likeBtn}
      >
        <Ionicons
          name={liked ? 'heart' : 'heart-outline'}
          size={26}
          color={liked ? '#FF2D55' : 'rgba(255, 255, 255, 0.75)'}
        />
      </TouchableOpacity>
    </View>
  );

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="none"
      statusBarTranslucent={true}
      onShow={runOpenSpring}
      onRequestClose={collapseToMiniPlayer}
    >
      <View
        style={[
          styles.modalRoot,
          {
            pointerEvents: visible && !isClosingRef.current ? 'auto' : 'none',
          },
        ]}
      >
      {/* Background Dimming Backdrop */}
      <Animated.View
        style={[
          styles.backdrop,
          { opacity: backdropOpacity },
        ]}
      >
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={collapseToMiniPlayer}
        />
      </Animated.View>

      {/* Collapsing Full Player Sheet */}
      <Animated.View
        style={[
          styles.modalWrapper,
          {
            transform: [
              { translateY },
              { scale },
            ],
          },
        ]}
        {...panResponder.panHandlers}
      >
        <AmbientPlayerBackground
          coverUrl={currentSong ? getHighResCoverArt(currentSong.cover, currentSong.id) : undefined}
          songId={currentSong?.id}
          songName={currentSong?.name}
          artistName={currentSong?.artist}
          gradientColors={currentSong?.gradientColors}
          isPlaying={isPlaying}
          isVisible={visible && !shouldPlayOpusVideo}
        >
          <SafeAreaView
            edges={['bottom']}
            style={[
              styles.safeArea,
              isTablet && { maxWidth: isTabletLandscape ? 1160 : 620, alignSelf: 'center', width: '100%' },
            ]}
          >
            {/* Floating Top Header Overlay */}
            <View
              style={[styles.topOverlay, { paddingTop: Math.max(insets.top, 8) }]}
              pointerEvents="box-none"
            >
              {shouldPlayOpusVideo && (
                <LinearGradient
                  colors={['rgba(0, 0, 0, 0.58)', 'transparent']}
                  style={styles.topScrim}
                  pointerEvents="none"
                />
              )}
              <TouchableOpacity
                style={styles.dragHandleContainer}
                activeOpacity={0.7}
                onPress={collapseToMiniPlayer}
              >
                <View style={styles.dragHandlePill} />
              </TouchableOpacity>

              <View style={styles.topBar} pointerEvents="box-none">
                <TouchableOpacity onPress={collapseToMiniPlayer} style={styles.topIconBtn}>
                  <Ionicons name="chevron-down" size={28} color="#ffffff" />
                </TouchableOpacity>

                <View style={styles.topRightActions} />
              </View>
            </View>

            {/* Center Main: Full-bleed Opus Video OR 3D Deck Carousel OR Synced Lyrics View */}
            <View
              style={[
                styles.centerContainer,
                !shouldPlayOpusVideo && {
                  paddingTop: Math.max(insets.top, 8) + 64,
                  paddingHorizontal: 20,
                },
              ]}
            >
              {showLyrics ? (
                <LyricsView />
              ) : (
                <View style={styles.deckOrCanvasContainer}>
                  {currentSong && (
                    <View
                      style={[
                        styles.deckCarouselWrapper,
                        shouldPlayOpusVideo && styles.deckCarouselHidden,
                      ]}
                      pointerEvents={shouldPlayOpusVideo ? 'none' : 'auto'}
                    >
                      <Deck3DCarousel
                        currentSong={currentSong}
                        upcomingQueue={upcomingQueue}
                        historyStack={history}
                        onSelectSong={(song) => playSong(song)}
                      />
                    </View>
                  )}

                  {/* Full-bleed edge-to-edge Opus video (with seamless full-bleed cover backdrop while resolving) */}
                  {shouldPlayOpusVideo && (
                    <View style={styles.canvasWrapper} pointerEvents="auto">
                      {canvasVideoUrl ? (
                        <VideoCanvasView
                          videoUrl={canvasVideoUrl}
                          isPlaying={isPlaying}
                          isVisible={shouldPlayOpusVideo}
                          qualityBadge={videoQualityBadge}
                          width="100%"
                          height="100%"
                          borderRadius={0}
                        />
                      ) : currentSong ? (
                        <View style={StyleSheet.absoluteFill} pointerEvents="none">
                          <ExpoImage
                            source={{ uri: getHighResCoverArt(currentSong.cover, currentSong.id) }}
                            style={StyleSheet.absoluteFill}
                            contentFit="cover"
                            cachePolicy="memory-disk"
                          />
                          <LinearGradient
                            colors={['transparent', 'rgba(5, 5, 8, 0.50)', 'rgba(5, 5, 8, 0.90)', '#050508']}
                            locations={[0, 0.42, 0.80, 1]}
                            style={StyleSheet.absoluteFill}
                          />
                        </View>
                      ) : null}
                    </View>
                  )}

                  {shouldPlayOpusVideo && (
                    <View style={styles.metaOverlayOnVideo} pointerEvents="box-none">
                      {songMetaRow}
                    </View>
                  )}
                </View>
              )}
            </View>

            <View style={[styles.bottomControlsSection, shouldPlayOpusVideo && styles.bottomControlsSeamless]}>
            {!shouldPlayOpusVideo && songMetaRow}

            {/* Scrubber Progress Slider */}
            <PlayerScrubber primaryColor={palette.primary} seekTo={seekTo} />

            {/* Primary Transport Controls */}
            <View style={styles.controlsRow}>
              <TouchableOpacity
                onPress={toggleShuffle}
                style={[styles.auxBtn, shuffle && styles.auxBtnActive]}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="shuffle"
                  size={20}
                  color={shuffle ? '#ffffff' : 'rgba(255, 255, 255, 0.45)'}
                />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={prevSong}
                style={styles.skipBtn}
                activeOpacity={0.7}
              >
                <Ionicons name="play-skip-back" size={28} color="#ffffff" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={togglePlay}
                style={styles.playPauseFab}
                activeOpacity={0.85}
              >
                {isLoading ? (
                  <Ionicons name="sync" size={30} color="#000000" />
                ) : (
                  <Ionicons
                    name={isPlaying ? 'pause' : 'play'}
                    size={34}
                    color="#000000"
                    style={!isPlaying ? { marginLeft: 3 } : undefined}
                  />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={nextSong}
                style={styles.skipBtn}
                activeOpacity={0.7}
              >
                <Ionicons name="play-skip-forward" size={28} color="#ffffff" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={toggleRepeat}
                style={[styles.auxBtn, repeatMode !== 'off' && styles.auxBtnActive]}
                activeOpacity={0.7}
              >
                <Ionicons
                  name={repeatMode === 'one' ? 'repeat-outline' : 'repeat'}
                  size={20}
                  color={repeatMode !== 'off' ? '#ffffff' : 'rgba(255, 255, 255, 0.45)'}
                />
              </TouchableOpacity>
            </View>

            {/* Bottom Floating Utilities: Lyrics & Queue Toggles */}
            <View style={styles.bottomUtilitiesRow}>

              <TouchableOpacity
                style={[
                  styles.utilityPill,
                  showLyrics && styles.utilityPillActive,
                ]}
                onPress={() => {
                  setShowLyrics((prev) => !prev);
                }}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="mic-outline"
                  size={16}
                  color={showLyrics ? '#000000' : '#ffffff'}
                />
                <Text
                  style={[
                    styles.utilityText,
                    showLyrics && styles.utilityTextActive,
                  ]}
                >
                  Lyrics
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.utilityPill}
                onPress={() => setShowQueue(true)}
                activeOpacity={0.8}
              >
                <Ionicons name="list-outline" size={16} color="#ffffff" />
                <Text style={styles.utilityText}>Queue ({upcomingQueue.length})</Text>
              </TouchableOpacity>
            </View>

            {/* Offline Status Banner */}
            <OfflineBanner
              style={{
                backgroundColor: 'rgba(0, 0, 0, 0.45)',
                borderTopColor: 'rgba(255, 255, 255, 0.08)',
                borderRadius: 8,
                marginTop: 8,
              }}
            />
            </View>
          </SafeAreaView>
        </AmbientPlayerBackground>

        </Animated.View>

        {/* Embedded Secondary Modals */}
        <QueueModal
          visible={showQueue}
          onClose={() => setShowQueue(false)}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: 'transparent',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
  },
  modalWrapper: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#050508',
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
  },
  gradientContainer: {
    flex: 1,
  },
  dragHandleContainer: {
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 6,
  },
  dragHandlePill: {
    width: 38,
    height: 4.5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.32)',
  },
  safeArea: {
    flex: 1,
    justifyContent: 'space-between',
    paddingBottom: Platform.OS === 'ios' ? 20 : 16,
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    paddingHorizontal: 20,
  },
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 110,
  },
  bottomControlsSection: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  bottomControlsSeamless: {
    backgroundColor: '#050508',
    paddingTop: 4,
  },
  metaOverlayOnVideo: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 16,
    zIndex: 25,
  },
  metaRowOnVideo: {
    marginBottom: 0,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  topRightActions: {
    width: 38,
    height: 38,
  },
  topIconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitleContainer: {
    alignItems: 'center',
    flex: 1,
    marginHorizontal: 12,
  },
  headerSubtitle: {
    fontSize: 10,
    fontWeight: '800',
    color: 'rgba(255, 255, 255, 0.6)',
    letterSpacing: 1.2,
    marginBottom: 2,
  },
  headerAlbum: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  segmentedToggleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(18, 22, 30, 0.72)',
    borderRadius: 22,
    padding: 3,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  segmentedOption: {
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderRadius: 18,
  },
  segmentedOptionActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    borderRadius: 18,
  },
  segmentedOptionDisabled: {
    opacity: 0.4,
  },
  segmentedText: {
    fontSize: 12,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.6)',
  },
  segmentedTextActive: {
    color: '#ffffff',
    fontWeight: '800',
  },
  segmentedTextDisabled: {
    color: 'rgba(255, 255, 255, 0.3)',
  },
  eqBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  eqText: {
    fontSize: 14,
  },
  centerContainer: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  deckOrCanvasContainer: {
    width: '100%',
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  deckCarouselWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  deckCarouselHidden: {
    opacity: 0,
  },
  canvasWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  canvasHidden: {
    opacity: 0,
    zIndex: -1,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  titleWrapper: {
    flex: 1,
    marginRight: 16,
  },
  songTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#ffffff',
    marginBottom: 4,
    letterSpacing: -0.3,
  },
  artistSourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  artistName: {
    fontSize: 15,
    color: 'rgba(255, 255, 255, 0.65)',
    fontWeight: '600',
    maxWidth: width * 0.55,
  },
  likeBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrubberContainer: {
    marginBottom: 12,
  },
  slider: {
    width: '100%',
    height: 40,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -8,
    paddingHorizontal: 4,
  },
  timeText: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.45)',
    fontWeight: '600',
  },
  controlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
    marginBottom: 16,
  },
  auxBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  auxBtnActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  skipBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    justifyContent: 'center',
    alignItems: 'center',
  },
  playPauseFab: {
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#ffffff',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.28,
    shadowRadius: 16,
    elevation: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.9)',
  },
  bottomUtilitiesRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 14,
  },
  utilityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 22,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  utilityPillActive: {
    backgroundColor: '#ffffff',
    borderColor: '#ffffff',
  },
  utilityText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#ffffff',
  },
  utilityTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
});
