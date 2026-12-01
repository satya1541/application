import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { PlatformType } from '@/services/chartsApi';

interface ChartPlatformLogoProps {
  platform: PlatformType;
  size?: number;
}

const PLATFORM_LOGOS: Partial<Record<PlatformType, number>> = {
  apple_music: require('@/assets/images/charts/apple-music-logo.png'),
  spotify: require('@/assets/images/charts/spotify-logo.png'),
  gaana: require('@/assets/images/charts/gaana-logo.png'),
};

/**
 * Renders the crisp official platform logo badge for Charts cards & headers
 * instead of text badges.
 */
export const ChartPlatformLogo: React.FC<ChartPlatformLogoProps> = React.memo(
  ({ platform, size = 26 }) => {
    const asset = PLATFORM_LOGOS[platform];
    if (asset) {
      return (
        <View style={[styles.logoShadow, { width: size, height: size }]}>
          <ExpoImage
            source={asset}
            style={{ width: size, height: size, borderRadius: platform === 'gaana' ? size * 0.24 : size / 2 }}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </View>
      );
    }

    // YouTube / Billboard fallback circular icon badge
    const iconSize = Math.round(size * 0.56);
    const bgColor = platform === 'youtube' ? '#FF0000' : '#3B82F6';
    return (
      <View
        style={[
          styles.vectorCircle,
          styles.logoShadow,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: bgColor,
          },
        ]}
      >
        <Ionicons
          name={platform === 'youtube' ? 'logo-youtube' : 'stats-chart'}
          size={iconSize}
          color="#FFFFFF"
        />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  logoShadow: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.45,
    shadowRadius: 4,
    elevation: 4,
  },
  vectorCircle: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
});
