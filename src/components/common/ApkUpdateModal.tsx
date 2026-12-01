import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { GLASS_THEME } from '@/constants/glassTheme';
import {
  dismissApkUpdateModal,
  openApkDownloadUrl,
  subscribeToApkUpdates,
  type ApkUpdateState,
} from '@/services/apkUpdateService';

/**
 * Full-screen dark-glass modal prompting users on older native Android APK builds
 * to download and install the newest APK release hosted on ext.sevennova.in.
 */
export const ApkUpdateModal: React.FC = () => {
  const [state, setState] = useState<ApkUpdateState | null>(null);
  const [isOpeningBrowser, setIsOpeningBrowser] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeToApkUpdates(setState);
    return unsubscribe;
  }, []);

  if (Platform.OS === 'web' || !state?.isModalVisible || !state.availableRelease) {
    return null;
  }

  const release = state.availableRelease;
  const notes =
    release.releaseNotes.length > 0
      ? release.releaseNotes
      : ['Includes native Android audio playback & background stability upgrades.'];

  const handleDownload = async () => {
    setIsOpeningBrowser(true);
    await openApkDownloadUrl();
    setIsOpeningBrowser(false);
  };

  const handleLater = () => {
    if (!state.isForceUpdate) {
      dismissApkUpdateModal().catch(() => {});
    }
  };

  return (
    <Modal
      visible={state.isModalVisible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleLater}
    >
      <View style={styles.backdrop}>
        <BlurView
          intensity={GLASS_THEME.blur.overlayIntensity}
          tint="dark"
          style={StyleSheet.absoluteFill}
        />
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={state.isForceUpdate ? undefined : handleLater}
        />

        <View style={styles.card}>
          <LinearGradient
            colors={['rgba(34, 197, 94, 0.18)', 'rgba(11, 15, 23, 0.96)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.cardGradient}
          >
            <View style={styles.headerRow}>
              <View style={styles.iconBadge}>
                <Ionicons name="cloud-download-outline" size={24} color={GLASS_THEME.colors.accentGreen} />
              </View>
              <View style={styles.titleBlock}>
                <Text style={styles.eyebrow}>
                  {state.isForceUpdate ? 'REQUIRED BUILD UPGRADE' : 'NEW NATIVE APK READY'}
                </Text>
                <Text style={styles.title}>
                  {state.isForceUpdate ? 'Update Shorty to Continue' : 'Shorty Update Available'}
                </Text>
              </View>
            </View>

            <View style={styles.versionFlow}>
              <View style={styles.versionPill}>
                <Text style={styles.versionLabel}>Installed</Text>
                <Text style={styles.versionValue}>v{state.currentNativeVersion}</Text>
              </View>
              <Ionicons name="arrow-forward" size={16} color={GLASS_THEME.colors.textSecondary} />
              <View style={[styles.versionPill, styles.versionPillNew]}>
                <Text style={styles.versionLabelNew}>New Build</Text>
                <Text style={styles.versionValueNew}>{release.displayVersion}</Text>
              </View>
            </View>

            <Text style={styles.explainer}>
              This update changes native Android modules, so please download and install the new APK over your existing app.
            </Text>

            <View style={styles.notesBox}>
              <Text style={styles.notesHeading}>WHAT'S NEW</Text>
              {notes.slice(0, 4).map((note, idx) => (
                <View key={`${idx}-${note.slice(0, 12)}`} style={styles.noteRow}>
                  <Ionicons name="checkmark-circle" size={14} color={GLASS_THEME.colors.accentGreen} />
                  <Text style={styles.noteText}>{note}</Text>
                </View>
              ))}
            </View>

            {release.checksumSha256 ? (
              <View style={styles.checksumBox}>
                <Ionicons name="shield-checkmark-outline" size={14} color={GLASS_THEME.colors.accentGreen} />
                <Text style={styles.checksumLabel}>SHA-256</Text>
                <Text style={styles.checksumValue} selectable numberOfLines={1} ellipsizeMode="middle">
                  {release.checksumSha256}
                </Text>
              </View>
            ) : null}

            {state.downloadError ? (
              <Text style={styles.errorText}>{state.downloadError}</Text>
            ) : null}

            <TouchableOpacity
              onPress={handleDownload}
              disabled={isOpeningBrowser}
              activeOpacity={0.85}
              style={styles.downloadBtn}
            >
              {isOpeningBrowser ? (
                <ActivityIndicator size="small" color="#052E16" />
              ) : (
                <>
                  <Ionicons name="download-outline" size={18} color="#052E16" />
                  <Text style={styles.downloadBtnText}>Download APK ({release.releaseTag})</Text>
                </>
              )}
            </TouchableOpacity>

            {!state.isForceUpdate ? (
              <TouchableOpacity
                onPress={handleLater}
                activeOpacity={0.75}
                style={styles.laterBtn}
              >
                <Text style={styles.laterBtnText}>Remind Me Later</Text>
              </TouchableOpacity>
            ) : null}

            <Text style={styles.footerHint}>
              Your liked songs, playlists & account stay saved when updating.
            </Text>
          </LinearGradient>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderRadius: GLASS_THEME.radii.cardLarge,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.35)',
    overflow: 'hidden',
    backgroundColor: '#0A0F17',
  },
  cardGradient: {
    padding: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  iconBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(34, 197, 94, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
  },
  eyebrow: {
    color: GLASS_THEME.colors.accentGreen,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginBottom: 2,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  versionFlow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  versionPill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: GLASS_THEME.colors.glassSurfaceDefault,
    borderWidth: 1,
    borderColor: GLASS_THEME.colors.borderDefault,
  },
  versionPillNew: {
    backgroundColor: 'rgba(34, 197, 94, 0.14)',
    borderColor: 'rgba(34, 197, 94, 0.36)',
  },
  versionLabel: {
    color: GLASS_THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  versionValue: {
    color: GLASS_THEME.colors.textPrimary,
    fontSize: 13.5,
    fontWeight: '800',
    marginTop: 2,
  },
  versionLabelNew: {
    color: GLASS_THEME.colors.accentGreen,
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  versionValueNew: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
    marginTop: 2,
  },
  explainer: {
    color: GLASS_THEME.colors.textSecondary,
    fontSize: 12.5,
    lineHeight: 18,
    marginBottom: 14,
  },
  notesBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: GLASS_THEME.colors.borderSubtle,
    marginBottom: 16,
    gap: 8,
  },
  notesHeading: {
    color: GLASS_THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  noteText: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 12.5,
    lineHeight: 17,
  },
  checksumBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: GLASS_THEME.colors.borderSubtle,
    marginBottom: 14,
  },
  checksumLabel: {
    color: GLASS_THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  checksumValue: {
    flex: 1,
    color: GLASS_THEME.colors.textSecondary,
    fontSize: 11,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  errorText: {
    color: '#F87171',
    fontSize: 12,
    marginBottom: 12,
    textAlign: 'center',
  },
  downloadBtn: {
    height: 46,
    borderRadius: 13,
    backgroundColor: GLASS_THEME.colors.accentGreen,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  downloadBtnText: {
    color: '#052E16',
    fontSize: 14.5,
    fontWeight: '900',
  },
  laterBtn: {
    height: 40,
    marginTop: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  laterBtnText: {
    color: GLASS_THEME.colors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  footerHint: {
    color: GLASS_THEME.colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 12,
  },
});
