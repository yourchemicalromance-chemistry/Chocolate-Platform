import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto';
import { Text } from '../../components/Text';
import { getDiscoveryPhotoUrl, getVideoAccessHeaders, type DiscoveryProfile } from '../../auth-api';

type Props = {
  profiles: DiscoveryProfile[];
  hasSearched: boolean;
  onOpenProfile?: (profileId: string) => void;
};

export function NearbyProfileResults({ profiles, hasSearched, onOpenProfile }: Props) {
  const [imageHeaders, setImageHeaders] = useState<Record<string, string>>({});
  const profileRows = Array.isArray(profiles)
    ? profiles.filter(profile => profile && typeof profile.id === 'string' && typeof profile.name === 'string' && typeof profile.image === 'string')
    : [];

  useEffect(() => {
    let active = true;
    void getVideoAccessHeaders().then(headers => { if (active) setImageHeaders(headers); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  if (!hasSearched) return null;

  return (
    <View style={styles.section}>
      <View style={styles.heading}>
        <View>
          <Text style={styles.title}>People nearby</Text>
          <Text style={styles.subtitle}>{profileRows.length} eligible {profileRows.length === 1 ? 'profile' : 'profiles'}</Text>
        </View>
        <Ionicons name="heart-outline" size={21} color="#F8DCC6" />
      </View>

      {profileRows.length === 0 ? (
        <View style={styles.emptyCard}>
          <View style={styles.emptyIcon}><Ionicons name="navigate-outline" size={23} color="#F8DCC6" /></View>
          <Text style={styles.emptyTitle}>No profiles in this radius yet</Text>
          <Text style={styles.emptyText}>Try a wider search radius. Only eligible profiles are shown here.</Text>
        </View>
      ) : profileRows.map(profile => {
        const distance = profile.distanceKm;
        const distanceLabel = distance !== null && Number.isFinite(distance)
          ? distance < 1 ? 'Under 1 km away' : `About ${distance} km away`
          : profile.distanceBand;

        return (
          <Pressable
            key={profile.id}
            style={({ pressed }) => [styles.profileCard, pressed && styles.profileCardPressed]}
            onPress={() => onOpenProfile?.(profile.id)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${profile.name}, age ${profile.age}${distanceLabel ? `, ${distanceLabel}` : ''}`}
          >
            <View style={styles.photoFrame} accessibilityLabel={profile.cardMarker === 'Ⓢ' ? 'Synthetic profile' : undefined}>
              <AuthenticatedProfilePhoto uri={getDiscoveryPhotoUrl(profile.image)} headers={imageHeaders} style={styles.photo} />
              {profile.cardMarker === 'Ⓢ' && <View style={styles.syntheticBadge}><Text style={styles.syntheticBadgeText}>Ⓢ</Text></View>}
            </View>
            <View style={styles.profileCopy}>
              <Text style={styles.name} numberOfLines={1}>{profile.name}, {profile.age}</Text>
              {!!profile.profession && <Text style={styles.profession} numberOfLines={1}>{profile.profession}</Text>}
              {!!distanceLabel && (
                <View style={styles.distanceRow}>
                  <Ionicons name="navigate-outline" size={13} color="#D5B58C" />
                  <Text style={styles.distance} numberOfLines={1}>{distanceLabel}</Text>
                </View>
              )}
              {!!profile.interests && <Text style={styles.interests} numberOfLines={1}>{profile.interests}</Text>}
              {!!profile.about && <Text style={styles.about} numberOfLines={2}>{profile.about}</Text>}
            </View>
            <Ionicons name="chevron-forward" size={18} color="#D5B58C" />
          </Pressable>
        );
      })}
    </View>
  );
}

export function NearbyResultsLoading() {
  return (
    <View style={styles.loadingCard}>
      <ActivityIndicator size="small" color="#F8DCC6" />
      <Text style={styles.loadingText}>Finding eligible profiles…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { width: '100%', gap: 11, marginBottom: 22 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 },
  title: { color: '#FFF0DF', fontSize: 18, fontWeight: '700' },
  subtitle: { color: '#B99E88', fontSize: 11, marginTop: 3 },
  emptyCard: { alignItems: 'center', gap: 8, padding: 20, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(213,181,140,0.2)', backgroundColor: 'rgba(43,26,18,0.75)' },
  emptyIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(213,181,140,0.12)' },
  emptyTitle: { color: '#FFF0DF', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: '#CDB9A7', fontSize: 11, lineHeight: 17, textAlign: 'center' },
  profileCard: { minHeight: 100, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 11, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(213,181,140,0.2)', backgroundColor: 'rgba(43,26,18,0.82)' },
  profileCardPressed: { opacity: 0.82 },
  photoFrame: { width: 68, height: 68, position: 'relative', overflow: 'hidden', borderRadius: 15, backgroundColor: '#160905' },
  photo: { width: 68, height: 68, borderRadius: 15 },
  syntheticBadge: { position: 'absolute', top: 4, right: 4, width: 19, height: 19, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(22,13,8,0.8)', borderWidth: 1, borderColor: 'rgba(248,220,198,0.6)' },
  syntheticBadgeText: { color: '#FFF0DF', fontSize: 10, lineHeight: 13 },
  profileCopy: { flex: 1, minWidth: 0, gap: 3 },
  name: { color: '#FFF0DF', fontSize: 15, fontWeight: '700' },
  profession: { color: '#F8DCC6', fontSize: 10, fontWeight: '600' },
  distanceRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  distance: { color: '#D5B58C', fontSize: 10, fontWeight: '600' },
  interests: { color: '#CDB9A7', fontSize: 10 },
  about: { color: '#B99E88', fontSize: 10, lineHeight: 14 },
  loadingCard: { minHeight: 74, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 16, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(213,181,140,0.18)', backgroundColor: 'rgba(43,26,18,0.7)' },
  loadingText: { color: '#CDB9A7', fontSize: 12 },
});
