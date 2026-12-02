import React, { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { getLocationSearchPreference, searchDiscoveryLocation, type DiscoveryProfile } from '../../auth-api';
import type { DiscoverySearchResultSet, SearchCoordinates } from '../../discovery-search';
import { NearbyLeafletMap } from './NearbyLeafletMap';
import { SearchResultsReadyPanel } from './SearchResultsReadyPanel';

type LocationSearchScreenProps = {
  onBack: () => void;
  onResults?: (result: DiscoverySearchResultSet | undefined) => void;
  activeSearch?: DiscoverySearchResultSet;
};

const RADIUS_OPTIONS = ['5 km', '10 km', '25 km', '50 km', '100 km'];

type LocationMapPreviewProps = {
  coordinates: { latitude: number; longitude: number };
  radiusKm: number;
  profiles: DiscoveryProfile[];
  style: StyleProp<ViewStyle>;
};

function LocationMapPreview({ coordinates, radiusKm, profiles, style }: LocationMapPreviewProps) {
  return (
    <View style={style}>
      <NearbyLeafletMap
        style={StyleSheet.absoluteFill}
        latitude={coordinates.latitude}
        longitude={coordinates.longitude}
        radiusKm={radiusKm}
        profiles={profiles}
        centerButtonLabel="Center map on selected location"
      />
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
    </View>
  );
}

export function LocationSearchScreen({ onBack, onResults, activeSearch }: LocationSearchScreenProps) {
  const [location, setLocation] = useState('');
  const [selectedRadius, setSelectedRadius] = useState('50 km');
  const [mapRegion, setMapRegion] = useState<{ latitude: number; longitude: number } | null>(null);
  const [results, setResults] = useState<DiscoveryProfile[]>([]);
  const [searchCompleted, setSearchCompleted] = useState(false);
  const [searchResultsReady, setSearchResultsReady] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const safeLocation = typeof location === 'string' ? location : '';
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      if (activeSearch?.source === 'location-search') {
        setLocation(activeSearch.locationLabel ?? '');
        setSelectedRadius(RADIUS_OPTIONS.includes(`${activeSearch.radiusKm} km`) ? `${activeSearch.radiusKm} km` : '50 km');
        setMapRegion(activeSearch.referenceCoordinates);
        setResults(activeSearch.profiles);
        setSearchCompleted(true);
        setSearchResultsReady(activeSearch.profiles.length > 0);
        return;
      }
      const saved = await getLocationSearchPreference();
      if (!active || !saved) return;
      setLocation(typeof saved.areaLabel === 'string' ? saved.areaLabel : '');
      if (RADIUS_OPTIONS.includes(`${saved.radiusKm} km`)) setSelectedRadius(`${saved.radiusKm} km`);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [activeSearch]);

  const runLocationSearch = async (
    coordinates: SearchCoordinates,
    label: string,
    radiusKm: number,
  ) => {
    setIsSearching(true);
    setSearchError('');
    setResults([]);
    setSearchResultsReady(false);
    setSearchCompleted(false);
    try {
      const response = await searchDiscoveryLocation({
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        locationLabel: label,
        radiusKm,
      });
      const safeResults = Array.isArray(response) ? response : [];
      setResults(safeResults);
      setSearchCompleted(true);
      setSearchResultsReady(safeResults.length > 0);
      onResults?.({
        profiles: safeResults,
        source: 'location-search',
        referenceCoordinates: coordinates,
        radiusKm,
        locationLabel: label,
      });
    } catch (error) {
      const httpStatus = typeof error === 'object' && error !== null && 'httpStatus' in error && typeof error.httpStatus === 'number'
        ? error.httpStatus
        : undefined;
      if (httpStatus === 401) {
        setSearchError('Your session has expired. Sign in again to search for profiles.');
      } else if (httpStatus === 429) {
        setSearchError('You have reached the location search limit. Please try again later.');
      } else if (httpStatus === 400) {
        setSearchError('The location search request was invalid. Check the location and selected radius, then try again.');
      } else if (httpStatus === 403) {
        setSearchError('Your account is not currently eligible to use location search.');
      } else if (httpStatus !== undefined && httpStatus >= 500) {
        setSearchError('Location search is temporarily unavailable. Please try again later.');
      } else {
        setSearchError('Location results could not be loaded. Check your connection and try again.');
      }
    } finally {
      setIsSearching(false);
    }
  };

  const handlePreview = async () => {
    if (!safeLocation.trim()) {
      setSearchError('Enter a city, region or country to search.');
      return;
    }
    let requestStage: 'geocoding' | 'search' = 'geocoding';
    try {
      setIsSearching(true);
      setSearchError('');
      setResults([]);
      setSearchResultsReady(false);
      setSearchCompleted(false);
      if (Platform.OS === 'android') {
        const currentPermission = await Location.getForegroundPermissionsAsync();
        const permission = currentPermission.granted ? currentPermission : await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) {
          setSearchError(permission.canAskAgain
            ? 'Allow location access while using CHOCOLATE to search places on this device.'
            : 'Location access is turned off for CHOCOLATE. Enable it in device settings, then try again.');
          return;
        }
      }
      const matches = await Location.geocodeAsync(safeLocation.trim());
      const match = Array.isArray(matches)
        ? matches.find(point => Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude))
        : undefined;
      if (!match) {
        setSearchError('Location not found. Try a more specific city, region or country.');
        return;
      }
      setMapRegion({ latitude: match.latitude, longitude: match.longitude });
      requestStage = 'search';
      await runLocationSearch(
        { latitude: match.latitude, longitude: match.longitude },
        safeLocation.trim(),
        Number.parseInt(selectedRadius, 10),
      );
    } catch {
      if (requestStage === 'geocoding') {
        setSearchError('This device could not find that place. Check the spelling and try another location.');
      }
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={['#2B1A12', '#21140E', '#160905']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <StatusBar barStyle="light-content" backgroundColor="#160905" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable onPress={onBack} style={styles.backButton} accessibilityRole="button" accessibilityLabel="Go back">
            <Text style={styles.backArrow}>‹</Text>
          </Pressable>
        </View>

        <View style={styles.headingContainer}>
          <Text style={styles.eyebrow}>YOUR WORLD, YOUR CHOICE</Text>
          <Text style={styles.title}>
            Explore people{' '}
            <Text style={styles.titleAccent}>anywhere</Text>
          </Text>
          
        </View>

        <View style={styles.formSection}>
          <Text style={styles.fieldLabel}>CITY OR COUNTRY</Text>
          <View style={styles.inputWrap}>
            <Ionicons name="search-outline" size={20} color="#CDB9A7" />
            <TextInput
              value={safeLocation}
              onChangeText={value => {
                setLocation(typeof value === 'string' ? value : '');
                setResults([]);
                setMapRegion(null);
                setSearchCompleted(false);
                setSearchResultsReady(false);
                setSearchError('');
              }}
              editable={!isSearching}
              placeholder="e.g. a city, region or country"
              placeholderTextColor="rgba(205,185,167,0.55)"
              autoCapitalize="words"
              returnKeyType="done"
              style={styles.input}
              accessibilityLabel="Search city or country"
            />
            {safeLocation.length > 0 && (
              <Pressable
                accessibilityLabel="Clear location"
                onPress={() => {
                  setLocation('');
                  setResults([]);
                  setMapRegion(null);
                  setSearchCompleted(false);
                  setSearchResultsReady(false);
                  setSearchError('');
                }}
                hitSlop={8}
              >
                <Ionicons name="close-circle" size={18} color="#B99E88" />
              </Pressable>
            )}
          </View>
        </View>

        <View style={styles.mapSection}>
          <View style={styles.mapHeadingRow}>
            <Text style={styles.mapSubheading}>{mapRegion ? 'SELECTED DESTINATION' : 'LOCATION PREVIEW'}</Text>
          </View>
          <View style={styles.mapFrame}>
            {mapRegion ? (
              <>
                <LocationMapPreview
                  style={styles.map}
                  coordinates={mapRegion}
                  radiusKm={Number.parseInt(selectedRadius, 10)}
                  profiles={results}
                />
                <View pointerEvents="none" style={styles.radarOverlay}>
                  <View style={styles.radarOuter}>
                    <View style={styles.radarMiddle}>
                      <View style={styles.radarInner} />
                    </View>
                  </View>
                </View>
              </>
            ) : (
              <View style={[styles.map, styles.mapPlaceholder]}>
                <Ionicons name="map-outline" size={30} color="#D5B58C" />
                <Text style={styles.mapPlaceholderText}>Search a place to preview its radius.</Text>
              </View>
            )}
          </View>
          <Text style={styles.mapFootnote}>The circle is centered on your searched destination; red markers show returned profiles with coordinates.</Text>
        </View>

        {searchResultsReady && <SearchResultsReadyPanel onGoToDashboard={onBack} />}
        {searchCompleted && results.length === 0 && (
          <View style={styles.noProfilesCard}>
            <Ionicons name="people-outline" size={21} color="#D5B58C" />
            <Text style={styles.noProfilesText}>No eligible profiles were found in this search area. Try a wider radius.</Text>
          </View>
        )}

        <View style={styles.locationCard}>
          <View style={styles.locationIconContainer}>
            <Ionicons name="navigate-outline" size={22} color="#D5B58C" />
          </View>
          <View style={styles.locationInfo}>
            <Text style={styles.locationLabel}>SEARCH LOCATION</Text>
            <Text style={styles.locationTitle}>{safeLocation.trim() || 'Choose a destination'}</Text>
            <Text style={styles.locationDescription}>The selected destination is used for this search and does not replace your device location.</Text>
          </View>
          <View style={styles.locationStatus}>
            <View style={[styles.statusDot, safeLocation.trim() && styles.statusDotActive]} />
            <Text style={styles.statusText}>{safeLocation.trim() ? 'SELECTED' : 'SET'}</Text>
          </View>
        </View>

        <View style={styles.radiusSection}>
          <View style={styles.sectionHeadingRow}>
            <Text style={styles.sectionTitle}>Search area</Text>
            <Text style={styles.selectedRadius} numberOfLines={1} ellipsizeMode="clip">{selectedRadius}</Text>
          </View>
          <Text style={styles.sectionDescription}>Set how far from your chosen location to explore.</Text>
          <View style={styles.radiusOptions}>
            {RADIUS_OPTIONS.map(radius => {
              const selected = selectedRadius === radius;
              return (
                <Pressable
                  key={radius}
                  disabled={isSearching}
                  onPress={() => {
                    setSelectedRadius(radius);
                    if (mapRegion && searchCompleted) {
                      void runLocationSearch(mapRegion, safeLocation.trim(), Number.parseInt(radius, 10));
                    }
                  }}
                  style={[styles.radiusOption, selected && styles.radiusOptionSelected]}
                >
                  <Text style={[styles.radiusText, selected && styles.radiusTextSelected]}>{radius}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.infoCard}>
          <Ionicons name="compass-outline" size={21} color="#D6A9D2" />
          <View style={styles.infoCopy}>
            <Text style={styles.infoTitle}>Explore beyond your location</Text>
            <Text style={styles.infoDescription}>Choose a destination manually, then edit the city or radius at any time.</Text>
          </View>
        </View>

        <Pressable
          disabled={isSearching}
          onPress={handlePreview}
          style={({ pressed }) => [styles.primaryButton, pressed && styles.primaryButtonPressed]}
        >
          {isSearching ? <ActivityIndicator color="#FFF0DF" /> : <Text style={styles.primaryButtonText}>Search profiles</Text>}
          {!isSearching && <Ionicons name="arrow-forward" size={19} color="#FFF0DF" />}
        </Pressable>
        {!!searchError && <Text style={styles.searchError}>{searchError}</Text>}

        <Text style={styles.bottomNote}>
          CONNECTIONS BEGIN WITH A LITTLE CURIOSITY
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#160905' },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 34,
  },
  backButton: {
    width: 42, height: 42, borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center', justifyContent: 'center',
  },
  backArrow: { color: '#FFF0DF', fontSize: 34, lineHeight: 38, marginTop: -5 },
  headerTextContainer: { alignItems: 'center' },
  brand: { color: '#F1DCE8', fontSize: 15, fontWeight: '800', letterSpacing: 3 },
  headerSubtitle: {
    color: '#A77B9A', fontSize: 9, fontWeight: '600',
    letterSpacing: 2, marginTop: 4,
  },
  headerSpacer: { width: 42 },
  headingContainer: { marginBottom: 22 },
  eyebrow: {
    color: '#D5B58C', fontSize: 10, fontWeight: '700',
    letterSpacing: 3, marginBottom: 12,
  },
  title: {
    color: '#FFF0DF', fontSize: 34, lineHeight: 42,
    fontWeight: '700', letterSpacing: -0.7,
  },
  titleAccent: { color: '#F8DCC6' },
  description: {
    color: '#CDB9A7', fontSize: 13, lineHeight: 21,
    marginTop: 12, maxWidth: 330,
  },
  mapSection: { marginBottom: 24 },
  mapHeadingRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 10,
  },
  mapSubheading: { color: '#D5B58C', fontSize: 8, fontWeight: '700', letterSpacing: 1.2 },
  mapFrame: { width: '100%', height: 280, position: 'relative', borderRadius: 18, overflow: 'hidden' },
  map: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  radarOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingBottom: 22 },
  radarOuter: { width: 230, height: 230, borderRadius: 115, borderWidth: 1, borderColor: 'rgba(213,181,140,0.22)', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(43,26,18,0.35)' },
  radarMiddle: { width: 175, height: 175, borderRadius: 88, borderWidth: 1, borderColor: 'rgba(213,181,140,0.30)', alignItems: 'center', justifyContent: 'center' },
  radarInner: { width: 120, height: 120, borderRadius: 60, borderWidth: 1, borderColor: 'rgba(213,181,140,0.40)', alignItems: 'center', justifyContent: 'center' },
  mapAttribution: {
    position: 'absolute', left: 8, bottom: 8, paddingHorizontal: 8, paddingVertical: 5,
    borderRadius: 8, borderWidth: 1, borderColor: 'rgba(213,181,140,0.22)',
    backgroundColor: 'rgba(22,9,5,0.84)',
  },
  mapAttributionText: { color: '#F2E2D1', fontSize: 8, lineHeight: 11 },
  mapPlaceholder: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 18, backgroundColor: '#21140E', borderWidth: 1, borderColor: 'rgba(213,181,140,0.2)' },
  mapPlaceholderText: { color: '#B99E88', fontSize: 11, textAlign: 'center' },
  mapFootnote: { color: '#B99E88', fontSize: 10, lineHeight: 15, marginTop: 8 },
  formSection: { gap: 10, marginBottom: 18 },
  fieldLabel: {
    color: '#FFF0DF', fontSize: 12, fontWeight: '700', letterSpacing: 0.5,
  },
  inputWrap: {
    minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 11,
    paddingHorizontal: 15, borderRadius: 15,
    borderWidth: 1, borderColor: 'rgba(213,181,140,0.24)',
    backgroundColor: '#2B1A12',
  },
  input: { flex: 1, color: '#FFF0DF', fontSize: 14, paddingVertical: 12 },
  locationCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#2B1A12',
    borderWidth: 1, borderColor: 'rgba(213,181,140,0.18)', borderRadius: 18,
    padding: 16, marginBottom: 30,
  },
  locationIconContainer: {
    width: 42, height: 42, borderRadius: 14, backgroundColor: 'rgba(213,181,140,0.12)',
    alignItems: 'center', justifyContent: 'center', marginRight: 13,
  },
  locationInfo: { flex: 1 },
  locationLabel: { color: '#D5B58C', fontSize: 9, fontWeight: '700', letterSpacing: 1.8 },
  locationTitle: { color: '#FFF0DF', fontSize: 14, fontWeight: '600', marginTop: 4 },
  locationDescription: { color: '#B99E88', fontSize: 10, lineHeight: 15, marginTop: 4 },
  locationStatus: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#D5B58C', marginRight: 5 },
  statusDotActive: { backgroundColor: '#65C98B' },
  statusText: { color: '#D5B58C', fontSize: 9, fontWeight: '700' },
  radiusSection: { marginBottom: 23 },
  sectionHeadingRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
  },
  sectionTitle: { color: '#FFF0DF', fontSize: 17, fontWeight: '600', flexShrink: 1 },
  selectedRadius: { color: '#D5B58C', fontSize: 12, fontWeight: '700', minWidth: 60, flexShrink: 0, textAlign: 'right' },
  sectionDescription: {
    color: '#B99E88', fontSize: 12, lineHeight: 18,
    marginTop: 7, marginBottom: 15,
  },
  radiusOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  radiusOption: {
    minHeight: 40, minWidth: 76, paddingHorizontal: 16, paddingVertical: 10,
    borderRadius: 20, borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.24)', backgroundColor: '#2B1A12',
    alignItems: 'center', justifyContent: 'center',
  },
  radiusOptionSelected: { backgroundColor: '#D5B58C', borderColor: '#D5B58C' },
  radiusText: { color: '#E8E3EA', fontSize: 12, fontWeight: '500' },
  radiusTextSelected: { color: '#160905', fontWeight: '700' },
  noProfilesCard: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, marginBottom: 18,
    borderRadius: 15, borderWidth: 1, borderColor: 'rgba(213,181,140,0.2)',
    backgroundColor: 'rgba(43,26,18,0.7)',
  },
  noProfilesText: { flex: 1, color: '#CDB9A7', fontSize: 11, lineHeight: 17 },
  infoCard: {
    flexDirection: 'row', gap: 12, padding: 15, marginBottom: 22,
    borderRadius: 16, borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.18)',
    backgroundColor: 'rgba(43,26,18,0.75)',
  },
  infoCopy: { flex: 1, gap: 5 },
  infoTitle: { color: '#FFF0DF', fontSize: 12, fontWeight: '700' },
  infoDescription: { color: '#CDB9A7', fontSize: 11, lineHeight: 17 },
  primaryButton: {
    minHeight: 54, borderRadius: 18, backgroundColor: '#4B2017',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 10, paddingHorizontal: 20,
    shadowColor: '#4B2017', shadowOpacity: 0.24, shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 }, elevation: 5,
  },
  primaryButtonPressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  primaryButtonText: {
    color: '#FFF0DF', fontSize: 13, fontWeight: '700', letterSpacing: 0.3,
  },
  searchError: { color: '#F0D7C4', fontSize: 11, lineHeight: 16, marginTop: 12 },
  bottomNote: {
    color: '#B99E88', fontSize: 8, fontWeight: '600',
    letterSpacing: 1.7, textAlign: 'center', marginTop: 23,
  },
});
