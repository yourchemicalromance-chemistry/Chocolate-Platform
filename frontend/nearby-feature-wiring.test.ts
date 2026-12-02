import app from './App.tsx?raw';
import nearby from './Chocolate/app/NearbyScreen.tsx?raw';
import nearbyMap from './Chocolate/app/NearbyLeafletMap.tsx?raw';
import nearbyMapHtml from './Chocolate/assets/NearbyLeafletMap.html?raw';
import locationSearch from './Chocolate/app/LocationSearchScreen.tsx?raw';
import readyPanel from './Chocolate/app/SearchResultsReadyPanel.tsx?raw';
import dashboard from './Chocolate/app/ChocolateUserDashboardScreen.tsx?raw';
import { describe, expect, it } from 'vitest';

describe('Nearby and Location Search UX', () => {
  it('keeps Nearby discovery and its selected radius working', () => {
    expect(nearby).toContain('Location.requestForegroundPermissionsAsync()');
    expect(nearby).toContain('Location.hasServicesEnabledAsync()');
    expect(nearby).toContain('Location.getCurrentPositionAsync');
    expect(nearby).toContain('discoverNearbyProfiles({ ...coordinates, areaLabel: label, radiusKm })');
    expect(nearby).toContain('runNearbySearch(userCoordinates, Number.parseInt(radius, 10)');
    expect(nearby).toContain("source: 'nearby', referenceCoordinates: coordinates, radiusKm");
    expect(nearby).not.toContain('Alert.alert(');
    expect(nearby).not.toContain('20.5937');
    expect(nearby).not.toContain('78.9629');
  });

  it('keeps Location Search geocoding and transfers its search coordinates', () => {
    expect(locationSearch).toContain('Location.geocodeAsync(safeLocation.trim())');
    expect(locationSearch).toContain('setMapRegion({ latitude: match.latitude, longitude: match.longitude })');
    expect(locationSearch).toContain('searchDiscoveryLocation({');
    expect(locationSearch).toContain('latitude: coordinates.latitude');
    expect(locationSearch).toContain("source: 'location-search'");
    expect(locationSearch).toContain('referenceCoordinates: coordinates');
    expect(locationSearch).not.toContain('Location.getCurrentPositionAsync');
    expect(locationSearch).not.toContain('userCoordinates');
    expect(locationSearch).not.toContain('Alert.alert(');
    expect(locationSearch).not.toContain('<NearbyProfileResults');
    expect(locationSearch).not.toContain('13.0827');
    expect(locationSearch).not.toContain('80.2707');
  });

  it('shows the exact inline success panel only when profiles were returned', () => {
    expect(readyPanel).toContain('Your search results are ready!');
    expect(readyPanel).toContain('Your search has been populated. Go back to Dashboard to explore the profiles.');
    expect(readyPanel).toContain('Go to Dashboard');
    expect(nearby).toContain('{searchResultsReady && <SearchResultsReadyPanel onGoToDashboard={onBack} />}');
    expect(locationSearch).toContain('{searchResultsReady && <SearchResultsReadyPanel onGoToDashboard={onBack} />}');
    expect(nearby).toContain('setSearchResultsReady(profiles.length > 0)');
    expect(locationSearch).toContain('setSearchResultsReady(safeResults.length > 0)');
    expect(locationSearch).toContain('{searchResultsReady && <SearchResultsReadyPanel onGoToDashboard={onBack} />}');
  });

  it('keeps Location Search in the Nearby map and search layout after results load', () => {
    expect(locationSearch).toContain('<View style={styles.mapFrame}>');
    expect(locationSearch).toContain('profiles={results}');
    expect(locationSearch).toContain('<View style={styles.locationCard}>');
    expect(locationSearch).toContain('<View style={styles.radiusSection}>');
    expect(locationSearch).toContain('if (mapRegion && searchCompleted)');
    expect(locationSearch).toContain('void runLocationSearch(mapRegion, safeLocation.trim()');
    expect(locationSearch).toContain('onPress={handlePreview}');
    expect(locationSearch).not.toContain('previewCard');
    expect(locationSearch).not.toContain('previewTitle');
    expect(locationSearch).not.toContain('Edit search');
  });

  it('persists active search context across navigation and clears only the requested feed state', () => {
    expect(app).toContain('activeSearch={pendingDiscoverySearch}');
    expect(app).toContain('onClearNearbySearch={clearNearbySearch}');
    expect(app).toContain('nearbyPreferenceCleared={nearbyPreferenceCleared}');
    expect(app).toContain('onReturnToNormalFeed={clearActiveDiscoverySearch}');
    expect(app).toContain('clearNearbySearchContext');
    expect(nearby).toContain("activeSearch?.source === 'nearby'");
    expect(locationSearch).toContain("activeSearch?.source === 'location-search'");
    expect(nearby).not.toContain('onResults?.(undefined)');
    expect(locationSearch).not.toContain('onResults?.(undefined)');
    expect(dashboard).toContain('Nearby profiles');
    expect(dashboard).toContain('Location Search profiles');
    expect(dashboard).toContain('Return to normal feed');
    expect(dashboard).toContain('setProfiles([])');
    expect(dashboard).toContain('feedExhausted.current = false');
    expect(dashboard).toContain('refreshFeed(partnerSearchQuery.trim() || undefined)');
  });

  it('clears Nearby preferences, results and coordinates from the explicit clear action', () => {
    expect(nearby).toContain('Clear Nearby Search');
    expect(nearby).toContain("setSelectedRadius('25 km')");
    expect(nearby).toContain('setUserCoordinates(null)');
    expect(nearby).toContain("setAreaLabel('')");
    expect(nearby).toContain('setNearbyProfiles([])');
    expect(nearby).toContain('onClearNearbySearch?.()');
  });

  it('keeps each radius fully visible and labels it with distance only', () => {
    expect(nearby).toContain('numberOfLines={1} ellipsizeMode="clip">{selectedRadius}</Text>');
    expect(locationSearch).toContain('numberOfLines={1} ellipsizeMode="clip">{selectedRadius}</Text>');
    expect(nearby).toContain('minWidth: 60');
    expect(locationSearch).toContain('minWidth: 60');
    expect(nearby).toContain('minWidth: 76');
    expect(locationSearch).toContain('minWidth: 76');
    expect(locationSearch).not.toContain('Within {selectedRadius}');
    expect(locationSearch).toContain('<Text style={styles.selectedRadius} numberOfLines={1} ellipsizeMode="clip">{selectedRadius}</Text>');
  });

  it('keeps actual map markers, radius circle and existing provider', () => {
    expect(nearby).toContain('userCoordinates={userCoordinates}');
    expect(nearby).toContain('profiles={nearbyProfiles}');
    expect(locationSearch).toContain('profiles={results}');
    expect(nearbyMap).toContain('getProfileCoordinates(profile)');
    expect(nearbyMap).toContain('profileMarkers');
    expect(nearbyMapHtml).toContain('background: #2e85e8');
    expect(nearbyMapHtml).toContain('background: #d83b3b');
    expect(nearbyMapHtml).toContain('profileMarkersLayer.clearLayers()');
    expect(nearbyMapHtml).toContain('hasUsableCoordinates(profile)');
    expect(nearbyMapHtml).toContain('L.circle(center');
  });
});
