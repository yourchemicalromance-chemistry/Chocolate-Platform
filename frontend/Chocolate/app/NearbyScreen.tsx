
import React, { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { discoverNearbyProfiles, getNearbyPreference, type DiscoveryProfile } from '../../auth-api';
import type { DiscoverySearchResultSet } from '../../discovery-search';
import { NearbyResultsLoading } from './NearbyProfileResults';
import { NearbyLeafletMap } from './NearbyLeafletMap';
import { SearchResultsReadyPanel } from './SearchResultsReadyPanel';
import {
  Linking,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';

type NearbyScreenProps = {
  onBack: () => void;
  onResults?: (result: DiscoverySearchResultSet | undefined) => void;
  onClearNearbySearch?: () => void;
  activeSearch?: DiscoverySearchResultSet;
  nearbyPreferenceCleared?: boolean;
};

const RADIUS_OPTIONS = ['5 km', '10 km', '25 km', '50 km', '100 km'];

export function NearbyScreen({ onBack, onResults, onClearNearbySearch, activeSearch, nearbyPreferenceCleared = false }: NearbyScreenProps) {
  const [selectedRadius, setSelectedRadius] = useState('25 km');
  const [userCoordinates, setUserCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [areaLabel, setAreaLabel] = useState('');
  const [locationStatus, setLocationStatus] = useState<'off' | 'on'>('off');
  const [isLocating, setIsLocating] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [nearbyProfiles, setNearbyProfiles] = useState<DiscoveryProfile[]>([]);
  const [searchCompleted, setSearchCompleted] = useState(false);
  const [searchResultsReady, setSearchResultsReady] = useState(false);
  const searchRequest = useRef(0);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      if (activeSearch?.source === 'nearby') {
        setNearbyProfiles(activeSearch.profiles);
        setUserCoordinates(activeSearch.referenceCoordinates);
        setAreaLabel(activeSearch.locationLabel ?? '');
        setLocationStatus('on');
        setSelectedRadius(RADIUS_OPTIONS.includes(`${activeSearch.radiusKm} km`) ? `${activeSearch.radiusKm} km` : '25 km');
        setSearchCompleted(true);
        setSearchResultsReady(activeSearch.profiles.length > 0);
        return;
      }
      if (nearbyPreferenceCleared) {
        setSelectedRadius('25 km');
        setAreaLabel('');
        return;
      }
      const saved = await getNearbyPreference();
      if (!active || !saved) return;
      if (RADIUS_OPTIONS.includes(`${saved.radiusKm} km`)) setSelectedRadius(`${saved.radiusKm} km`);
      if (typeof saved.areaLabel === 'string') setAreaLabel(saved.areaLabel);
    }).catch(() => undefined);
    return () => { active = false; searchRequest.current += 1; };
  }, [activeSearch, nearbyPreferenceCleared]);

  const runNearbySearch = async (
    coordinates: { latitude: number; longitude: number },
    radiusKm: number,
    label?: string,
  ) => {
    const requestId = ++searchRequest.current;
    setIsSearching(true);
    setLocationError('');
    try {
      const response = await discoverNearbyProfiles({ ...coordinates, areaLabel: label, radiusKm });
      if (requestId !== searchRequest.current) return;
      const profiles = Array.isArray(response) ? response : [];
      setNearbyProfiles(profiles);
      onResults?.({ profiles, source: 'nearby', referenceCoordinates: coordinates, radiusKm, ...(label ? { locationLabel: label } : {}) });
      setSearchCompleted(true);
      setSearchResultsReady(profiles.length > 0);
    } catch {
      if (requestId === searchRequest.current) setLocationError('Nearby profiles could not be loaded. Check your connection and try again.');
    } finally {
      if (requestId === searchRequest.current) setIsSearching(false);
    }
  };

  const clearLocationResults = () => {
    searchRequest.current += 1;
    setUserCoordinates(null);
    setAreaLabel('');
    setLocationStatus('off');
    setNearbyProfiles([]);
    setSearchCompleted(false);
    setSearchResultsReady(false);
  };

  const clearNearbySearch = () => {
    searchRequest.current += 1;
    setSelectedRadius('25 km');
    setUserCoordinates(null);
    setAreaLabel('');
    setLocationStatus('off');
    setNearbyProfiles([]);
    setSearchCompleted(false);
    setSearchResultsReady(false);
    setLocationError('');
    onClearNearbySearch?.();
  };

  const handleEnableDiscovery = async () => {
    setLocationError('');
    try {
      setIsLocating(true);
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        clearLocationResults();
        setLocationError(permission.canAskAgain
          ? 'Location permission is needed to find profiles around you. You can allow access while using CHOCOLATE.'
          : 'Location access is turned off for CHOCOLATE. Enable it in your device settings, then try again.');
        return;
      }
      if (!await Location.hasServicesEnabledAsync()) {
        clearLocationResults();
        setLocationError('Location services are turned off. Turn on your device location and try again.');
        return;
      }

      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coordinates = {
        latitude: current.coords.latitude,
        longitude: current.coords.longitude,
      };
      if (!Number.isFinite(coordinates.latitude) || !Number.isFinite(coordinates.longitude)) {
        clearLocationResults();
        setLocationError('Your device did not return a usable location. Please try again.');
        return;
      }
      const place = await Location.reverseGeocodeAsync(coordinates).catch(() => []);
      const firstPlace = Array.isArray(place) ? place[0] : undefined;
      const label = firstPlace ? [firstPlace.city, firstPlace.region, firstPlace.country].filter((part): part is string => typeof part === 'string' && part.length > 0).join(', ') : '';
      setAreaLabel(label);
      setUserCoordinates(coordinates);
      setLocationStatus('on');
      await runNearbySearch(coordinates, Number.parseInt(selectedRadius, 10), label || undefined);
    } catch (error) {
      clearLocationResults();
      setLocationError(error instanceof Error && /location|position|provider|timeout/i.test(error.message)
        ? 'Your device could not determine its location. Check GPS availability and try again.'
        : 'Unable to access your location right now. Please try again.');
    } finally {
      setIsLocating(false);
    }
  };

  return (
    <LinearGradient
      colors={['#2B1A12', '#21140E', '#160905']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.container}
    >
      <StatusBar barStyle="light-content" backgroundColor="#160905" />

      <ScrollView
        style={styles.screenScroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <Pressable onPress={onBack} style={styles.backButton} accessibilityRole="button" accessibilityLabel="Go back">
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
        </View>

        {/* Heading */}
        <View style={styles.headingContainer}>
          <Text style={styles.eyebrow}>YOUR WORLD, CLOSER</Text>

          <Text style={styles.title}>
            Discover{'\n'}
            <Text style={styles.titleAccent}>Nearby</Text>
          </Text>

          <Text style={styles.description}>
            Sometimes the best connections are closer than you think.
            Explore people around your location.
          </Text>
        </View>

        {/* Live map with connection radar layered over it */}
        <View style={styles.mapSection}>
          <View style={styles.mapHeadingRow}>
            <Text style={styles.mapSubheading}>{locationStatus === 'on' ? 'CURRENT LOCATION' : 'LOCATION PREVIEW'}</Text>
          </View>
          <View style={styles.mapFrame}>
            {userCoordinates ? (
              <>
                <NearbyLeafletMap
                  style={styles.map}
                  latitude={userCoordinates.latitude}
                  longitude={userCoordinates.longitude}
                  radiusKm={Number.parseInt(selectedRadius, 10)}
                  userCoordinates={userCoordinates}
                  profiles={nearbyProfiles}
                />

                <View pointerEvents="none" style={styles.radarOverlay}>
                  <View style={styles.radarOuter}>
                    <View style={styles.radarMiddle}>
                      <View style={styles.radarInner} />
                    </View>
                  </View>
                </View>

                <View pointerEvents="box-none" style={styles.mapAttribution}>
                  <Text
                    accessibilityRole="link"
                    onPress={() => { void Linking.openURL('https://www.geoapify.com/').catch(() => undefined); }}
                    style={styles.mapAttributionText}
                  >
                    Powered by Geoapify
                  </Text>
                  <Text style={styles.mapAttributionText}>© OpenMapTiles</Text>
                  <Text style={styles.mapAttributionText}>© OpenStreetMap contributors</Text>
                </View>
              </>
            ) : (
              <View style={[styles.map, styles.mapPlaceholder]}>
                <View style={styles.radarOuter}>
                  <View style={styles.radarMiddle}>
                    <View style={styles.radarInner}>
                      <View style={styles.radarCenter}>
                        <Ionicons name="locate-outline" size={26} color="#F8DCC6" />
                      </View>
                    </View>
                  </View>
                </View>
                <Text style={styles.mapPlaceholderText}>
                  Your map appears after location access is enabled.
                </Text>
              </View>
            )}
          </View>
          <Text style={styles.mapFootnote}>
            {locationStatus === 'on'
              ? 'Blue marks your current location; red marks returned profiles. This map and radius are private to you.'
              : 'Enable Nearby Discovery to use your current location. Red markers appear for returned profiles with coordinates.'}
          </Text>
        </View>

        {searchResultsReady && <SearchResultsReadyPanel onGoToDashboard={onBack} />}
        {searchCompleted && nearbyProfiles.length === 0 && (
          <View style={styles.noProfilesCard}>
            <Ionicons name="people-outline" size={21} color="#D5B58C" />
            <Text style={styles.noProfilesText}>No eligible profiles were found in this search area. Try a wider radius.</Text>
          </View>
        )}

        {/* Location card */}
        <View style={styles.locationCard}>
          <View style={styles.locationIconContainer}>
            <Text style={styles.locationIcon}>⌖</Text>
          </View>

          <View style={styles.locationInfo}>
            <Text style={styles.locationLabel}>YOUR LOCATION</Text>
            <Text style={styles.locationTitle}>{areaLabel || 'Current location'}</Text>
            <Text style={styles.locationDescription}>
              {locationStatus === 'on' ? 'Used to find eligible profiles at your selected radius' : 'Location access is required to find profiles around you'}
            </Text>
          </View>

          <View style={styles.locationStatus}>
            <View style={[styles.statusDot, locationStatus === 'on' && styles.statusDotActive]} />
            <Text style={styles.statusText}>{locationStatus === 'on' ? 'ON' : 'OFF'}</Text>
          </View>
        </View>

        {/* Distance selection */}
        <View style={styles.radiusSection}>
          <View style={styles.sectionHeadingRow}>
            <Text style={styles.sectionTitle}>Discovery radius</Text>
            <Text style={styles.selectedRadius} numberOfLines={1} ellipsizeMode="clip">{selectedRadius}</Text>
          </View>

          <Text style={styles.sectionDescription}>
            How far would you like to explore?
          </Text>

          <View style={styles.radiusOptions}>
            {RADIUS_OPTIONS.map((radius) => {
              const isSelected = selectedRadius === radius;

              return (
                <Pressable
                  key={radius}
                  disabled={isLocating || isSearching}
                  onPress={() => {
                    setSelectedRadius(radius);
                    if (userCoordinates) void runNearbySearch(userCoordinates, Number.parseInt(radius, 10), areaLabel || undefined);
                  }}
                  style={[
                    styles.radiusOption,
                    isSelected && styles.radiusOptionSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.radiusText,
                      isSelected && styles.radiusTextSelected,
                    ]}
                  >
                    {radius}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={isLocating || isSearching}
          onPress={clearNearbySearch}
          style={({ pressed }) => [styles.clearSearchButton, pressed && styles.clearSearchButtonPressed]}
        >
          <Ionicons name="close-circle-outline" size={18} color="#D5B58C" />
          <Text style={styles.clearSearchText}>Clear Nearby Search</Text>
        </Pressable>

        {!!locationError && (
          <View style={styles.locationErrorCard}>
            <Ionicons name="alert-circle-outline" size={21} color="#F8DCC6" />
            <View style={styles.locationErrorCopy}>
              <Text style={styles.locationErrorText}>{locationError}</Text>
              <Pressable
                disabled={isLocating || isSearching}
                onPress={() => userCoordinates
                  ? void runNearbySearch(userCoordinates, Number.parseInt(selectedRadius, 10), areaLabel || undefined)
                  : void handleEnableDiscovery()}
              >
                <Text style={styles.locationRetry}>TRY AGAIN</Text>
              </Pressable>
            </View>
          </View>
        )}
        {isSearching && <NearbyResultsLoading />}
        {/* Privacy note */}
        <View style={styles.privacyCard}>
          <Text style={styles.privacyIcon}>✧</Text>
          <View style={styles.privacyTextContainer}>
            <Text style={styles.privacyTitle}>
              Your privacy matters
            </Text>
            <Text style={styles.privacyDescription}>
              Your exact location will never be displayed to other
              members. You stay in control of your discoverability.
            </Text>
          </View>
        </View>

        {/* CTA */}
        <Pressable
          disabled={isLocating || isSearching}
          onPress={handleEnableDiscovery}
          style={({ pressed }) => [
            styles.primaryButton,
            pressed && styles.primaryButtonPressed,
          ]}
        >
          <Text style={styles.primaryButtonText}>
            {isLocating ? 'Finding your location…' : isSearching ? 'Searching nearby…' : locationStatus === 'on' ? 'Refresh My Location' : 'Enable Nearby Discovery'}
          </Text>
          <Text style={styles.primaryButtonArrow}>→</Text>
        </Pressable>

        <Text style={styles.bottomNote}>
          CONNECTIONS BEGIN WITH A LITTLE CURIOSITY
        </Text>
      </ScrollView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#160905',
  },
  screenScroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 40,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 38,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#2B1A12',
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    color: '#FFF0DF',
    fontSize: 34,
    lineHeight: 38,
    marginTop: -5,
  },
  headerTextContainer: {
    alignItems: 'center',
  },
  brand: {
    color: '#FFF0DF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 3,
  },
  headerSubtitle: {
    color: '#D5B58C',
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 3,
    marginTop: 4,
  },
  headerSpacer: {
    width: 42,
  },

  // Heading
  headingContainer: {
    marginBottom: 28,
  },
  eyebrow: {
    color: '#D5B58C',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 3,
    marginBottom: 12,
  },
  title: {
    color: '#FFF0DF',
    fontSize: 36,
    lineHeight: 41,
    fontWeight: '600',
    letterSpacing: -1,
  },
  titleAccent: {
    color: '#F8DCC6',
  },
  description: {
    color: '#CDB9A7',
    fontSize: 13,
    lineHeight: 21,
    marginTop: 13,
    maxWidth: 310,
  },

  // Radar layered over the map
  mapFrame: {
    width: '100%',
    height: 280,
    position: 'relative',
    borderRadius: 18,
    overflow: 'hidden',
  },
  radarOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 22,
  },
  radarOuter: {
    width: 230,
    height: 230,
    borderRadius: 115,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(43,26,18,0.35)',
  },
  radarMiddle: {
    width: 175,
    height: 175,
    borderRadius: 88,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.30)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarInner: {
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.40)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarCenter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#2B1A12',
    borderWidth: 1,
    borderColor: '#D5B58C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarCaption: {
    color: '#FFF0DF',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 2.2,
    marginTop: 12,
    textShadowColor: 'rgba(22,9,5,0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  radarSubcaption: {
    color: '#B99E88',
    fontSize: 11,
    marginTop: 6,
  },

  mapSection: {
    marginBottom: 24,
  },
  mapHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  mapHeading: {
    color: '#FFF0DF',
    fontSize: 16,
    fontWeight: '600',
  },
  mapSubheading: {
    color: '#D5B58C',
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  map: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  mapPlaceholder: {
    backgroundColor: '#21140E',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  mapPlaceholderText: { color: '#B99E88', fontSize: 11, textAlign: 'center', marginTop: 12 },
  mapAttribution: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.22)',
    backgroundColor: 'rgba(22,9,5,0.84)',
  },
  mapAttributionText: {
    color: '#F2E2D1',
    fontSize: 8,
    lineHeight: 11,
  },
  mapFootnote: {
    color: '#B99E88',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 8,
  },

  // Location
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2B1A12',
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.18)',
    borderRadius: 18,
    padding: 16,
    marginBottom: 30,
  },
  locationIconContainer: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: 'rgba(213,181,140,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 13,
  },
  locationIcon: {
    color: '#D5B58C',
    fontSize: 27,
  },
  locationInfo: {
    flex: 1,
  },
  locationLabel: {
    color: '#D5B58C',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1.8,
    marginBottom: 5,
  },
  locationTitle: {
    color: '#FFF0DF',
    fontSize: 14,
    fontWeight: '600',
  },
  locationDescription: {
    color: '#CDB9A7',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 4,
  },
  locationStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D5B58C',
    marginRight: 5,
  },
  statusDotActive: { backgroundColor: '#65C98B' },
  statusText: {
    color: '#D5B58C',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },

  // Radius
  radiusSection: {
    marginBottom: 24,
  },
  sectionHeadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionTitle: {
    color: '#FFF0DF',
    fontSize: 17,
    fontWeight: '600',
    flexShrink: 1,
  },
  selectedRadius: {
    color: '#D5B58C',
    fontSize: 12,
    fontWeight: '700',
    minWidth: 60,
    flexShrink: 0,
    textAlign: 'right',
  },
  sectionDescription: {
    color: '#CDB9A7',
    fontSize: 12,
    marginTop: 7,
    marginBottom: 16,
  },
  radiusOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  radiusOption: {
    minWidth: 76,
    paddingHorizontal: 17,
    paddingVertical: 11,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.24)',
    backgroundColor: '#2B1A12',
    alignItems: 'center',
  },
  radiusOptionSelected: {
    backgroundColor: 'rgba(248,220,198,0.12)',
    borderColor: '#D5B58C',
  },
  radiusText: {
    color: '#CDB9A7',
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 0,
  },
  radiusTextSelected: {
    color: '#FFF0DF',
    fontWeight: '700',
  },
  clearSearchButton: { minHeight: 42, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginTop: -9, marginBottom: 17, borderRadius: 13, borderWidth: 1, borderColor: 'rgba(213,181,140,0.34)', backgroundColor: 'rgba(43,26,18,0.7)' },
  clearSearchButtonPressed: { opacity: 0.78 },
  clearSearchText: { color: '#D5B58C', fontSize: 11, fontWeight: '700' },
  noProfilesCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, marginBottom: 18, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(213,181,140,0.2)', backgroundColor: 'rgba(43,26,18,0.7)' },
  noProfilesText: { flex: 1, color: '#CDB9A7', fontSize: 11, lineHeight: 17 },
  locationErrorCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 13, marginBottom: 17, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(248,220,198,0.24)', backgroundColor: 'rgba(75,32,23,0.72)' },
  locationErrorCopy: { flex: 1, gap: 8 },
  locationErrorText: { color: '#F0D7C4', fontSize: 11, lineHeight: 16 },
  locationRetry: { color: '#F8DCC6', fontSize: 10, fontWeight: '700', letterSpacing: 1 },

  // Privacy
  privacyCard: {
    flexDirection: 'row',
    backgroundColor: 'rgba(43,26,18,0.75)',
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.18)',
    borderRadius: 16,
    padding: 15,
    marginBottom: 25,
  },
  privacyIcon: {
    color: '#D5B58C',
    fontSize: 22,
    marginRight: 12,
    marginTop: -2,
  },
  privacyTextContainer: {
    flex: 1,
  },
  privacyTitle: {
    color: '#FFF0DF',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 5,
  },
  privacyDescription: {
    color: '#CDB9A7',
    fontSize: 11,
    lineHeight: 17,
  },

  // Button
  primaryButton: {
    minHeight: 56,
    borderRadius: 17,
    backgroundColor: '#4B2017',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    shadowColor: '#A75D96',
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 5,
  },
  primaryButtonPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.99 }],
  },
  primaryButtonText: {
    color: '#FFF0DF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  primaryButtonArrow: {
    color: '#FFF0DF',
    fontSize: 20,
    marginLeft: 12,
  },
  bottomNote: {
    color: '#B99E88',
    fontSize: 8,
    fontWeight: '600',
    letterSpacing: 2,
    textAlign: 'center',
    marginTop: 23,
  },
});
