import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto';
import { Text } from '../../components/Text';
import { getDiscoveryPhotoUrl, getDiscoverySaved, getVideoAccessHeaders, removeSavedDiscoveryProfile, type DiscoveryProfile } from '../../auth-api';

const PAGE_SIZE = 30;
const ESPRESSO = '#160D08';
const CARD = '#24130D';
const CREAM = '#FFF0DF';
const GOLD = '#D5B58C';

type Props = {
  onBack: () => void;
  onOpenProfile: (profileId: string, isSyntheticTarget?: boolean) => void;
};

export function ChocolateSavedProfilesScreen({ onBack, onOpenProfile }: Props) {
  const [profiles, setProfiles] = useState<DiscoveryProfile[]>([]);
  const [headers, setHeaders] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [loadMoreError, setLoadMoreError] = useState('');
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const requestId = useRef(0);
  const hasLoaded = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    setRefreshing(hasLoaded.current);
    setLoading(!hasLoaded.current);
    setError('');
    setLoadMoreError('');
    try {
      const [rows, authHeaders] = await Promise.all([
        getDiscoverySaved(0, PAGE_SIZE),
        getVideoAccessHeaders().catch(() => ({})),
      ]);
      if (request !== requestId.current) return;
      setProfiles(rows);
      setHeaders(authHeaders);
      setPage(0);
      setHasMore(rows.length === PAGE_SIZE);
      hasLoaded.current = true;
    } catch (loadError) {
      if (request === requestId.current) setError(loadError instanceof Error ? loadError.message : 'Saved Profiles could not be loaded.');
    } finally {
      if (request === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => { requestId.current += 1; };
  }, [refresh]);

  const loadMore = async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const rows = await getDiscoverySaved(nextPage, PAGE_SIZE);
      setProfiles(current => {
        const existing = new Set(current.map(profile => profile.id));
        return [...current, ...rows.filter(profile => !existing.has(profile.id))];
      });
      setPage(nextPage);
      setHasMore(rows.length === PAGE_SIZE);
    } catch (loadError) {
      setLoadMoreError(loadError instanceof Error ? loadError.message : 'More saved profiles could not be loaded.');
    } finally {
      setLoadingMore(false);
    }
  };

  const removeProfile = async (profile: DiscoveryProfile) => {
    if (removingId) return;
    setRemovingId(profile.id);
    setError('');
    try {
      await removeSavedDiscoveryProfile(profile.id);
      setProfiles(current => current.filter(row => row.id !== profile.id));
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'This profile could not be removed.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to Dashboard" onPress={onBack} style={styles.headerButton}>
          <Ionicons name="arrow-back" size={23} color={CREAM} />
        </Pressable>
        <Text variant="heading3" color={CREAM} style={styles.headerTitle}>Saved Profiles</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Refresh Saved Profiles" onPress={() => void refresh()} disabled={refreshing} style={styles.headerButton}>
          {refreshing ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="refresh-outline" size={21} color={GOLD} />}
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.state}>
          <ActivityIndicator size="large" color={GOLD} />
          <Text variant="bodySmall" color={CREAM}>Loading your saved profiles…</Text>
        </View>
      ) : error && profiles.length === 0 ? (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={36} color={GOLD} />
          <Text variant="label" color={CREAM}>Saved Profiles could not be loaded</Text>
          <Text variant="caption" color={GOLD}>Check your connection and try again.</Text>
          <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.retryButton}>
            <Text variant="label" color={ESPRESSO}>TRY AGAIN</Text>
          </Pressable>
        </View>
      ) : profiles.length === 0 ? (
        <View style={styles.state}>
          <Ionicons name="bookmark-outline" size={38} color={GOLD} />
          <Text variant="heading3" color={CREAM}>Keep a profile close</Text>
          <Text variant="bodySmall" color={GOLD} style={styles.emptyCopy}>Like privately saves a profile here. The other person is not notified.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          <Text variant="caption" color={GOLD} style={styles.intro}>Only you can see the profiles you save.</Text>
          {!!error && (
            <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.errorBanner}>
              <Ionicons name="cloud-offline-outline" size={17} color={GOLD} />
              <Text variant="caption" color={CREAM} style={styles.errorCopy}>{error} Tap to refresh.</Text>
            </Pressable>
          )}
          {profiles.map(profile => (
            <View key={profile.id} style={styles.card}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${profile.name}, age ${profile.age}`}
                onPress={() => onOpenProfile(profile.id, profile.cardMarker === 'Ⓢ')}
                style={styles.profileButton}
              >
                <View style={styles.photoWrap}>
                  <AuthenticatedProfilePhoto uri={getDiscoveryPhotoUrl(profile.image)} headers={headers} style={styles.photo} />
                </View>
                <View style={styles.profileText}>
                  <Text variant="label" color={CREAM} numberOfLines={1}>{profile.name}, {profile.age}</Text>
                  {!!profile.profession && <Text variant="caption" color={GOLD} numberOfLines={1}>{profile.profession}</Text>}
                  {!!profile.location && <Text variant="caption" color="#C7B7A8" numberOfLines={1}>{profile.location}</Text>}
                  {!!profile.interests && <Text variant="caption" color="#C7B7A8" numberOfLines={2}>{profile.interests}</Text>}
                  {!!profile.about && <Text variant="caption" color="#C7B7A8" numberOfLines={2}>{profile.about}</Text>}
                </View>
                <Ionicons name="chevron-forward" size={19} color={GOLD} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${profile.name} from Saved Profiles`}
                accessibilityState={{ disabled: removingId !== null }}
                disabled={removingId !== null}
                onPress={() => void removeProfile(profile)}
                style={styles.removeButton}
              >
                {removingId === profile.id ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="bookmark-outline" size={17} color={GOLD} />}
                <Text variant="caption" color={GOLD}>{removingId === profile.id ? 'REMOVING…' : 'REMOVE FROM SAVED'}</Text>
              </Pressable>
            </View>
          ))}
          {loadMoreError ? (
            <View style={styles.loadMoreState}>
              <Text variant="caption" color={CREAM}>{loadMoreError}</Text>
              <Pressable accessibilityRole="button" onPress={() => void loadMore()} style={styles.loadMoreButton}>
                <Text variant="label" color={GOLD}>TRY AGAIN</Text>
              </Pressable>
            </View>
          ) : hasMore ? (
            <Pressable accessibilityRole="button" disabled={loadingMore} onPress={() => void loadMore()} style={styles.loadMoreButton}>
              {loadingMore ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="chevron-down" size={17} color={GOLD} />}
              <Text variant="label" color={GOLD}>{loadingMore ? 'LOADING…' : 'LOAD MORE'}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ESPRESSO },
  header: { minHeight: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#4A2C20' },
  headerButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 13, paddingHorizontal: 30 },
  emptyCopy: { textAlign: 'center', maxWidth: 320 },
  retryButton: { minHeight: 42, paddingHorizontal: 20, justifyContent: 'center', alignItems: 'center', borderRadius: 22, backgroundColor: GOLD, marginTop: 4 },
  list: { padding: 16, paddingBottom: 36, gap: 13 },
  intro: { marginBottom: 2 },
  errorBanner: { minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: '#77533B', backgroundColor: CARD },
  errorCopy: { flex: 1 },
  card: { borderRadius: 17, borderWidth: 1, borderColor: '#4A2C20', backgroundColor: CARD, overflow: 'hidden' },
  profileButton: { minHeight: 116, flexDirection: 'row', alignItems: 'center', gap: 13, padding: 13 },
  photoWrap: { width: 82, height: 92, overflow: 'hidden', borderRadius: 13, backgroundColor: '#382116' },
  photo: { width: '100%', height: '100%' },
  profileText: { flex: 1, minWidth: 0, gap: 3 },
  removeButton: { minHeight: 43, borderTopWidth: 1, borderTopColor: '#4A2C20', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  loadMoreState: { alignItems: 'center', gap: 8, paddingTop: 5 },
  loadMoreButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: '#77533B', borderRadius: 22, backgroundColor: CARD },
});
