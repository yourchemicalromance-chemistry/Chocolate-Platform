import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { DiscoveryProfile } from '../../auth-api';
import { getProfileCoordinates, isUsableCoordinates, type SearchCoordinates } from '../../discovery-search';

type NearbyLeafletMapProps = {
  latitude: number;
  longitude: number;
  radiusKm: number;
  userCoordinates?: SearchCoordinates | null;
  profiles?: DiscoveryProfile[];
  centerButtonLabel?: string;
  style?: StyleProp<ViewStyle>;
};

type MapMessage = {
  type: 'state' | 'recenter';
  latitude: number;
  longitude: number;
  radiusKm: number;
  userCoordinates?: SearchCoordinates;
  profileMarkers: { id: string; latitude: number; longitude: number }[];
  tileTemplate: string;
};

const GEOAPIFY_API_KEY = process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY?.trim();
const TILE_TEMPLATE = GEOAPIFY_API_KEY
  ? `https://maps.geoapify.com/v1/tile/dark-matter-dark-grey/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(GEOAPIFY_API_KEY)}`
  : undefined;
const MAP_HTML = Image.resolveAssetSource(require('../assets/NearbyLeafletMap.html'))?.uri;

export function NearbyLeafletMap({ latitude, longitude, radiusKm, userCoordinates, profiles = [], centerButtonLabel = 'Center map on your location', style }: NearbyLeafletMapProps) {
  const webViewRef = useRef<WebView>(null);
  const [webViewLoaded, setWebViewLoaded] = useState(false);
  const [webViewFailed, setWebViewFailed] = useState(false);

  const mapState = useMemo<MapMessage | null>(() => {
    if (!TILE_TEMPLATE || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(radiusKm) || radiusKm <= 0) {
      return null;
    }
    const seenProfileIds = new Set<string>();
    const profileMarkers = profiles.flatMap(profile => {
      if (!profile || typeof profile.id !== 'string' || seenProfileIds.has(profile.id)) return [];
      seenProfileIds.add(profile.id);
      const coordinates = getProfileCoordinates(profile);
      return coordinates ? [{ id: profile.id, ...coordinates }] : [];
    });
    return {
      type: 'state',
      latitude,
      longitude,
      radiusKm,
      ...(isUsableCoordinates(userCoordinates) ? { userCoordinates } : {}),
      profileMarkers,
      tileTemplate: TILE_TEMPLATE,
    };
  }, [latitude, longitude, radiusKm, userCoordinates, profiles]);

  const sendMapState = useCallback((type: MapMessage['type'] = 'state') => {
    if (!mapState || !webViewRef.current) return;
    const message = { ...mapState, type };
    webViewRef.current.injectJavaScript(`window.updateNearbyMap && window.updateNearbyMap(${JSON.stringify(message)}); true;`);
  }, [mapState]);

  useEffect(() => {
    if (webViewLoaded) sendMapState();
  }, [sendMapState, webViewLoaded]);

  const handleMessage = useCallback((_event: WebViewMessageEvent) => {
    // Leaflet keeps the map camera and coordinates inside this device's WebView.
  }, []);

  if (!TILE_TEMPLATE) {
    return (
      <View style={[styles.fallback, style]}>
        <Ionicons name="map-outline" size={28} color="#D5B58C" />
        <Text style={styles.fallbackText}>Map tiles are unavailable. Add EXPO_PUBLIC_GEOAPIFY_API_KEY to the Expo environment and reload.</Text>
      </View>
    );
  }

  if (!MAP_HTML || webViewFailed) {
    return (
      <View style={[styles.fallback, style]}>
        <Ionicons name="map-outline" size={28} color="#D5B58C" />
        <Text style={styles.fallbackText}>The Nearby map could not be opened. Please reload and try again.</Text>
      </View>
    );
  }

  const handleLoad = () => {
    setWebViewLoaded(true);
  };

  return (
    <View style={[styles.container, style]}>
      <WebView
        ref={webViewRef}
        source={{ uri: MAP_HTML }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        setSupportMultipleWindows={false}
        onLoad={handleLoad}
        onMessage={handleMessage}
        onError={() => setWebViewFailed(true)}
        style={styles.webView}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={centerButtonLabel}
        onPress={() => sendMapState('recenter')}
        style={styles.locateButton}
      >
        <Ionicons name="locate-outline" size={21} color="#F8DCC6" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden', backgroundColor: '#160905' },
  webView: { flex: 1, backgroundColor: '#160905' },
  fallback: { alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: '#21140E' },
  fallbackText: { color: '#B99E88', fontSize: 11, textAlign: 'center', marginTop: 12 },
  locateButton: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(43,26,18,0.96)',
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.48)',
  },
});
