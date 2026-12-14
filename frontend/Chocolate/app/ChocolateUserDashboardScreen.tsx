import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    ActivityIndicator,
    Dimensions,
    Animated,
    Modal,
    PanResponder,
    Pressable,
    ScrollView,
    StatusBar,
    StyleSheet,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { GestureHandlerRootView, ScrollView as GestureHandlerScrollView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { colors, radii, spacing } from '../../theme';
import { Text } from '../../components/Text';
import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto';
import { ChocolatePieceIcon } from '../components/ChocolatePieceIcon';
import { ChocolateLogo } from '../components/ChocolateLogo/ChocolateLogo';
import { CompatibilitySummary } from '../components/CompatibilityPresentation';
import { getDiscoveryFeed, startDiscoveryFeedSnapshot, continueDiscoveryFeedSnapshot, updateDiscoveryFeedSnapshotPosition, searchDirectDiscoveryUsers, resetSyntheticDiscoveryImpressions, getDiscoveryStats, getDiscoveryMatches, getIncomingDiscoveryChocolates, getDiscoveryNotifications, markDiscoveryNotificationRead, unmatchDiscoveryProfile, getDiscoverySaved, getDiscoveryPhotoUrl, getVideoAccessHeaders, getDatingIntents, saveDatingIntents, getDiscoveryModes, saveDiscoveryModes, getBrowsePreferences, saveBrowsePreferences, recordProfileAction, saveDiscoveryProfile, removeSavedDiscoveryProfile, type DatingIntent, type DiscoveryMode, type DiscoveryMatch, type DiscoveryNotification, type IncomingDiscoveryChocolate, type DiscoveryProfile, type DiscoveryFeedFilters, type DashboardDiscoveryFilters, type BrowsePreferenceValues, type DiscoveryCompatibility } from '../../auth-api';
import { DISCOVERY_MODE_CHOICES, profilesForDiscoveryMode } from '../../discovery-mode';
import { getSearchDistanceLabel, uniqueDiscoveryProfiles, type DiscoverySearchResultSet } from '../../discovery-search';
import { DEFAULT_DISCOVERY_INTENT, replaceDiscoveryProfiles, resolveSavedDashboardIntent } from '../../discovery-refresh';
import {
    DASHBOARD_DISCOVERY_ACTION_WIDTH,
    DASHBOARD_DISCOVERY_CONTROL_GAP,
    getDashboardDiscoveryDropdownLayout,
    getDashboardDiscoveryPillWidth,
    getNotificationDrawerWidth,
} from '../../dashboard-controls-layout';
import { appendUniqueDiscoveryProfiles, DISCOVERY_FEED_PAGE_SIZE, isDiscoveryFeedPageExhausted } from '../../discovery-feed-pagination';
import { filterPassedProfiles } from '../../discovery-removal';
import { persistBrowsePreferencesAndRefreshIfLatest, toggleBrowsePreference, visibleBrowsePreferenceChips } from '../../browse-preferences';
import { INTERESTS, LIFESTYLES } from '../profile-preference-options';
import { isCurrentDiscoveryRequest } from '../../discovery-request-generation';

type DashboardFilterType = 'discovery' | 'intent';
type SocialPanel = 'chocolates' | 'matches' | 'savedProfiles' | 'notifications';

type DashboardProps = {
    onLogout?: () => void;
    onOpenProfile?: () => void;
    onOpenOtherProfile?: (profileId: string, isSyntheticTarget?: boolean) => void;
    onOpenSavedProfile?: (profileId: string, isSyntheticTarget?: boolean) => void;
    resumeSocialPanel?: 'savedProfiles' | null;
    onSocialPanelResumeConsumed?: () => void;
    savedProfilesScrollPosition?: number;
    onSavedProfilesScrollPositionChange?: (position: number) => void;
    passedProfileIds?: string[];
    onOpenSavedProfiles?: () => void;
    onOpenNearby?: () => void;
    onOpenLocationSearch?: () => void;
    onOpenKismat?: (previousMode: DiscoveryMode, filters?: DiscoveryFeedFilters) => void;
    onDiscoveryModeChange?: (mode: string) => void;
    onOpenPrivacyLock?: () => void;
    onOpenDashboardFilter?: (filterType: DashboardFilterType) => void;
    onDashboardFiltersInvoked?: () => void;
    onOpenVideoVerification?: () => void;
    onOpenVideoReviews?: () => void;
    isVideoReviewer?: boolean;
    videoReviewPending?: boolean;
    activeDiscoveryMode?: string;
    activeSearchIntent?: string;
    activeDiscoveryFilters?: DashboardDiscoveryFilters;
    onDiscoveryFiltersChange?: (filters: DashboardDiscoveryFilters) => void;
    initialDiscoverySearch?: DiscoverySearchResultSet;
    onReturnToNormalFeed?: () => void;
};

type Profile = {
    id: string;
    name: string;
    age: number;
    distance: string;
    profession: string;
    location: string;
    interests: string;
    about: string;
    image: string;
    online?: boolean;
    verified?: boolean;
    cardMarker?: 'Ⓢ';
    matchId?: string;
} & DiscoveryCompatibility;

type IconName = React.ComponentProps<typeof Ionicons>['name'];

// ── Chocolate palette (matches landing / login / signup) ──
const GOLD = '#F8DCC6';
const ESPRESSO = '#160D08';
const COCOA = '#4B2017';
const CHAMPAGNE = '#F8DCC6';
const CREAM = '#FFF0DF';
const PROFILE_CARD_WIDTH = Math.min(Dimensions.get('window').width * 0.72, 310);
const PROFILE_CARD_GAP = 14;
const CARD_SNAP_INTERVAL = PROFILE_CARD_WIDTH + PROFILE_CARD_GAP;
const SAVED_PROFILES_PAGE_SIZE = 30;

const DISCOVERY_MODE_ICONS: Record<DiscoveryMode, IconName> = {
    algorithmic: 'flame-outline',
    browse: 'people-outline',
    kismat: 'sparkles-outline',
};
const DISCOVERY_MODE_OPTIONS = DISCOVERY_MODE_CHOICES.filter(option => option.id !== 'kismat').map(option => ({
    ...option,
    icon: DISCOVERY_MODE_ICONS[option.id],
}));

const modeTitle = (mode: DiscoveryMode) => DISCOVERY_MODE_OPTIONS.find(option => option.id === mode)!.title;
const modeId = (title: string): DiscoveryMode | undefined => DISCOVERY_MODE_OPTIONS.find(option => option.title === title)?.id;
const newFeedRequestId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

const SEARCH_INTENT_OPTIONS = [
    { id: 'serious', title: 'Serious Relationship', icon: 'heart-outline' as IconName },
    { id: 'casual', title: 'Casual Dating', icon: 'cafe-outline' as IconName },
    { id: 'flirting', title: 'Fun & Flirting', icon: 'sparkles-outline' as IconName },
    { id: 'exploring', title: 'Open to Exploring', icon: 'compass-outline' as IconName },
    { id: 'marriage', title: 'Marriage', icon: 'infinite-outline' as IconName },
] as const;

const PROFILE_BROWSE_PREFERENCE_OPTIONS = {
    interests: INTERESTS.map(({ label }) => label),
    lifestyles: LIFESTYLES.map(({ label }) => label),
};

const drawerItems = [
    { label: 'Home', icon: 'home-outline' },
    { label: 'Kismat', icon: 'sparkles-outline' },
    { label: 'Matches', icon: 'heart-outline' },
    { label: 'Messages', icon: 'chatbubbles-outline' },
    { label: 'Premium', icon: 'diamond-outline' },
    { label: 'Appearance', icon: 'color-palette-outline' },
    { label: 'Settings', icon: 'settings-outline' },
    { label: 'Privacy Controls', icon: 'shield-checkmark-outline' },
    { label: 'Video Verification', icon: 'videocam-outline' },
    { label: 'Help & Support', icon: 'help-circle-outline' },
    { label: 'Log Out', icon: 'log-out-outline' },
] as const;

const bottomItems = [
    { label: 'Home', icon: 'home' },
    { label: 'Chocolate', icon: 'heart-outline' },
    { label: 'Chats', icon: 'chatbubble-ellipses-outline' },
    { label: 'Profile', icon: 'person-outline' },
] as const;

const plans = [
    {
        name: 'Free',
        tag: 'Discover',
        description: 'Discover people and express interest.',
        features: [
            { text: 'Browse profiles and basic discovery' },
            { text: 'Unlimited private Likes and mutual Chocolate matches' },
            { text: 'No sending, reading or replying to messages', unavailable: true },
        ],
    },
    {
        name: 'Standard',
        tag: 'Connect',
        description: 'Broader discovery and filtering.',
        features: [
            { text: 'Everything in Free' },
            { text: 'Standard search filters and discovery tools' },
            { text: 'Messaging and voice or video calls require Premium', unavailable: true },
        ],
    },
    {
        name: 'Premium',
        tag: 'Advanced',
        premium: true,
        description: 'More discovery power, visibility and discretion.',
        features: [
            { text: 'Everything in Free and Standard' },
            { text: 'Message mutual Chocolate matches' },
            { text: 'Voice and video calls with mutual Chocolate matches' },
            { text: 'Advanced discovery filters and profile visibility' },
            { text: 'Advanced search filters, profile boost and priority visibility' },
            { text: 'Advanced Privacy & Discoverability, including the contact Exception List' },
        ],
    },
] as const;

export function UserDashboardScreen({
    onLogout,
    onOpenProfile,
    onOpenOtherProfile,
    onOpenSavedProfile,
    resumeSocialPanel,
    onSocialPanelResumeConsumed,
    savedProfilesScrollPosition = 0,
    onSavedProfilesScrollPositionChange,
    passedProfileIds = [],
    onOpenSavedProfiles,
    onOpenNearby,
    onOpenLocationSearch,
    onOpenKismat,
    onDiscoveryModeChange,
    onOpenPrivacyLock,
    onOpenDashboardFilter,
    onDashboardFiltersInvoked,
    onOpenVideoVerification,
    onOpenVideoReviews,
    isVideoReviewer = false,
    videoReviewPending = false,
    activeDiscoveryMode = 'Algorithmic',
    activeSearchIntent = 'Serious Relationship',
    activeDiscoveryFilters = {},
    onDiscoveryFiltersChange,
    initialDiscoverySearch,
    onReturnToNormalFeed,
}: DashboardProps) {
    const { width: windowWidth } = useWindowDimensions();
    const discoveryPillWidth = getDashboardDiscoveryPillWidth(windowWidth);
    const discoveryDropdownLayout = getDashboardDiscoveryDropdownLayout(windowWidth);
    const discoveryFiltersDropdownWidth = Math.min(300, Math.max(0, windowWidth - spacing.md * 2));
    const notificationDrawerWidth = getNotificationDrawerWidth(windowWidth);
    const [drawerVisible, setDrawerVisible] = useState(false);
    const [activeTab, setActiveTab] = useState('Home');
    const [likedProfiles, setLikedProfiles] = useState<string[]>([]);
    const [chocolateSentProfiles, setChocolateSentProfiles] = useState<string[]>([]);
    const [savedProfiles, setSavedProfiles] = useState<string[]>([]);
    const [partnerSearchQuery, setPartnerSearchQuery] = useState('');
    const [partnerSearchLoading, setPartnerSearchLoading] = useState(false);
    const [partnerSearchError, setPartnerSearchError] = useState(false);
    const [feedFilters, setFeedFilters] = useState<DashboardDiscoveryFilters>(activeDiscoveryFilters);
    const [filterVisible, setFilterVisible] = useState(false);
    const [filterMinAge, setFilterMinAge] = useState(activeDiscoveryFilters.minAge?.toString() ?? '');
    const [filterMaxAge, setFilterMaxAge] = useState(activeDiscoveryFilters.maxAge?.toString() ?? '');
    const [intentDropdownVisible, setIntentDropdownVisible] = useState(false);
    const [selectedSearchIntent, setSelectedSearchIntent] = useState(activeSearchIntent);
    const [discoveryDropdownVisible, setDiscoveryDropdownVisible] = useState(false);
    const [selectedDiscoveryMode, setSelectedDiscoveryMode] = useState(activeDiscoveryMode);
    const selectedDiscoveryModeRef = useRef(activeDiscoveryMode);
    const partnerSearchQueryRef = useRef(partnerSearchQuery);
    const [browsePreferencesExpanded, setBrowsePreferencesExpanded] = useState(false);
    const [browseInterestsExpanded, setBrowseInterestsExpanded] = useState(false);
    const [browseLifestyleExpanded, setBrowseLifestyleExpanded] = useState(false);
    const [browsePreferences, setBrowsePreferences] = useState<BrowsePreferenceValues>({ minAge: 18, maxAge: 100, interests: [], lifestyles: [] });
    const browsePreferencesRef = useRef<BrowsePreferenceValues>({ minAge: 18, maxAge: 100, interests: [], lifestyles: [] });
    const [browsePreferenceOptions, setBrowsePreferenceOptions] = useState<{ interests: string[]; lifestyles: string[] }>(PROFILE_BROWSE_PREFERENCE_OPTIONS);
    const [browsePreferencesLoaded, setBrowsePreferencesLoaded] = useState(false);
    const [browsePreferencesSaving, setBrowsePreferencesSaving] = useState(false);
    const browsePreferencesVersion = useRef(0);
    const browsePreferencesTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const browsePreferencesSaveQueue = useRef<Promise<unknown>>(Promise.resolve());
    const dashboardActive = useRef(true);
    useEffect(() => {
        dashboardActive.current = true;
        return () => {
            dashboardActive.current = false;
            if (browsePreferencesTimer.current) {
                clearTimeout(browsePreferencesTimer.current);
                browsePreferencesTimer.current = null;
                const save = browsePreferencesSaveQueue.current
                    .catch(() => undefined)
                    .then(() => saveBrowsePreferences(browsePreferencesRef.current));
                browsePreferencesSaveQueue.current = save;
                void save.catch(() => undefined);
            }
        };
    }, []);
    const [isDiscoveryRefreshing, setIsDiscoveryRefreshing] = useState(false);
    const [discoveryRefreshError, setDiscoveryRefreshError] = useState('');
    const [notificationVisible, setNotificationVisible] = useState(false);
    const [socialPanel, setSocialPanel] = useState<SocialPanel>('notifications');
    const [incomingChocolates, setIncomingChocolates] = useState<IncomingDiscoveryChocolate[]>([]);
    const [respondingToChocolateId, setRespondingToChocolateId] = useState<string | null>(null);
    const [notificationRows, setNotificationRows] = useState<DiscoveryNotification[]>([]);
    const [socialBusy, setSocialBusy] = useState(false);
    const [socialError, setSocialError] = useState('');
    const [savedSocialProfiles, setSavedSocialProfiles] = useState<DiscoveryProfile[]>([]);
    const [savedSocialPage, setSavedSocialPage] = useState(0);
    const [savedSocialHasMore, setSavedSocialHasMore] = useState(false);
    const [savedSocialLoadingMore, setSavedSocialLoadingMore] = useState(false);
    const [savedSocialLoadError, setSavedSocialLoadError] = useState('');
    const [savedSocialRemovingId, setSavedSocialRemovingId] = useState<string | null>(null);
    // New, UI-only state for the deck and the collapsed plan list
    const [deckIndex, setDeckIndex] = useState(0);
    const [plansOpen, setPlansOpen] = useState(false);
    const [profiles, setProfiles] = useState<Profile[]>([]);
    const [activeSnapshotId, setActiveSnapshotId] = useState<string | null>(null);
    const [mutualMatches, setMutualMatches] = useState<Profile[]>([]);
    const [matchesLoading, setMatchesLoading] = useState(true);
    const [matchesRefreshing, setMatchesRefreshing] = useState(false);
    const [matchesError, setMatchesError] = useState('');
    const [unmatchingMatchIds, setUnmatchingMatchIds] = useState<string[]>([]);
    const [discoveryStats, setDiscoveryStats] = useState<{ likes: number; matches: number; messages: number | null } | null>(null);
    const [imageHeaders, setImageHeaders] = useState<Record<string, string>>({});
    const [isLoadingProfiles, setIsLoadingProfiles] = useState(true);
    const [profileActionBusy, setProfileActionBusy] = useState(false);
    const carouselRef = useRef<ScrollView>(null);
    const savedSocialScrollRef = useRef<ScrollView>(null);
    const restoreSavedSocialScrollRef = useRef(resumeSocialPanel === 'savedProfiles');
    const [carouselReady, setCarouselReady] = useState(false);
    const actionLock = useRef(false);
    const modeChangeLock = useRef(false);
    const skipAutoRefresh = useRef(false);
    const partnerSearchLock = useRef(false);
    const partnerSearchGeneration = useRef(0);
    const feedPage = useRef(0);
    const feedExhausted = useRef(false);
    const pageLoadLock = useRef(false);
    const feedVersion = useRef(0);
    const activeSnapshotIdRef = useRef<string | null>(null);
    const feedCursor = useRef<string | null>(null);
    const feedPositionRevision = useRef(0);
    const positionRequestVersion = useRef(0);
    const savedIntentRef = useRef<DatingIntent | undefined>(undefined);
    const [socialDrawerProgress] = useState(() => new Animated.Value(0));
    const matchRequestId = useRef(0);
    const matchesLoaded = useRef(false);
    const unmatchingMatchIdsRef = useRef(new Set<string>());
    const invalidateFeedRequests = () => {
        feedVersion.current += 1;
        pageLoadLock.current = false;
        feedPage.current = 0;
        feedExhausted.current = false;
        feedCursor.current = null;
        feedPositionRevision.current = 0;
        positionRequestVersion.current += 1;
        activeSnapshotIdRef.current = null;
        setActiveSnapshotId(null);
    };
    const refreshFeed = useCallback(async (
        query?: string,
        modeTitle = selectedDiscoveryMode,
        filters: DashboardDiscoveryFilters = feedFilters,
        intent: DatingIntent | undefined = savedIntentRef.current,
        snapshotAction: 'resume' | 'refresh' = 'resume',
    ) => {
        const isPartnerSearch = Boolean(query);
        if (isPartnerSearch && partnerSearchLock.current) return;
        const mode = modeId(modeTitle);
        if (!mode) throw new Error('Select a discovery mode before refreshing the feed.');
        const partnerGeneration = isPartnerSearch ? ++partnerSearchGeneration.current : undefined;
        if (isPartnerSearch) {
            partnerSearchLock.current = true;
            setPartnerSearchLoading(true);
            setPartnerSearchError(false);
        }
        const version = ++feedVersion.current;
        pageLoadLock.current = true;
        try {
            const snapshot = !query && mode !== 'kismat'
                ? await startDiscoveryFeedSnapshot({ mode, intent, pageSize: DISCOVERY_FEED_PAGE_SIZE, filters, action: snapshotAction, requestId: newFeedRequestId() })
                : null;
            const rows = query
                ? await searchDirectDiscoveryUsers(query)
                : snapshot?.profiles ?? await getDiscoveryFeed(mode, undefined, 0, DISCOVERY_FEED_PAGE_SIZE, filters, intent);
            if (!isCurrentDiscoveryRequest(version, feedVersion.current) || (isPartnerSearch && partnerGeneration !== partnerSearchGeneration.current)) return;
            if (snapshot) {
                activeSnapshotIdRef.current = snapshot.snapshotId;
                positionRequestVersion.current += 1;
                setActiveSnapshotId(snapshot.snapshotId);
                feedCursor.current = snapshot.nextCursor;
                feedPositionRevision.current = snapshot.positionRevision;
            } else {
                activeSnapshotIdRef.current = null;
                setActiveSnapshotId(null);
                feedCursor.current = null;
            }
            const mapped = query ? rows : profilesForDiscoveryMode(rows, mode);
            setProfiles(mapped.map(row => ({ ...row, image: getDiscoveryPhotoUrl(row.image), distance: row.distanceBand ?? 'Distance hidden' })));
            feedPage.current = 0;
            feedExhausted.current = snapshot ? snapshot.exhausted : !!query || mode === 'kismat' || isDiscoveryFeedPageExhausted(rows);
            setDeckIndex(0);
            setCarouselReady(false);
        } catch (error) {
            if (isPartnerSearch && partnerGeneration === partnerSearchGeneration.current) setPartnerSearchError(true);
            throw error;
        } finally {
            if (isCurrentDiscoveryRequest(version, feedVersion.current)) pageLoadLock.current = false;
            if (isPartnerSearch && partnerGeneration === partnerSearchGeneration.current) {
                partnerSearchLock.current = false;
                setPartnerSearchLoading(false);
            }
        }
    }, [selectedDiscoveryMode, feedFilters, setDeckIndex]);
    const scheduleBrowsePreferencesUpdate = (next: BrowsePreferenceValues) => {
        if (modeChangeLock.current) return;
        browsePreferencesRef.current = next;
        setBrowsePreferences(next);
        const version = ++browsePreferencesVersion.current;
        if (selectedDiscoveryModeRef.current.toLowerCase() === 'browse') invalidateFeedRequests();
        if (browsePreferencesTimer.current) clearTimeout(browsePreferencesTimer.current);
        setBrowsePreferencesSaving(true);
        browsePreferencesTimer.current = setTimeout(() => {
            browsePreferencesTimer.current = null;
            const persist = () => {
                const save = browsePreferencesSaveQueue.current
                    .catch(() => undefined)
                    .then(() => saveBrowsePreferences(next));
                browsePreferencesSaveQueue.current = save;
                return save;
            };
            const completion = persistBrowsePreferencesAndRefreshIfLatest(
                version,
                () => browsePreferencesVersion.current,
                persist,
                () => dashboardActive.current && selectedDiscoveryModeRef.current.toLowerCase() === 'browse' && !partnerSearchQueryRef.current.trim() && !initialDiscoverySearch
                    ? refreshFeed(undefined, 'Browse')
                    : Promise.resolve(),
            );
            void completion.catch(error => {
                if (dashboardActive.current && version === browsePreferencesVersion.current) {
                    Alert.alert('Browse preferences not saved', error instanceof Error ? error.message : 'Please try again.');
                }
            }).finally(() => {
                if (dashboardActive.current && version === browsePreferencesVersion.current) setBrowsePreferencesSaving(false);
            });
        }, 450);
    };
    const toggleBrowseInterest = (value: string) => {
        scheduleBrowsePreferencesUpdate({
            ...browsePreferencesRef.current,
            interests: toggleBrowsePreference(browsePreferencesRef.current.interests, value),
        });
    };
    const toggleBrowseLifestyle = (value: string) => {
        scheduleBrowsePreferencesUpdate({
            ...browsePreferencesRef.current,
            lifestyles: toggleBrowsePreference(browsePreferencesRef.current.lifestyles, value),
        });
    };
    const visibleBrowseInterests = visibleBrowsePreferenceChips(
        browseInterestsExpanded,
        browsePreferenceOptions.interests,
        browsePreferences.interests,
    );
    const visibleBrowseLifestyles = visibleBrowsePreferenceChips(
        browseLifestyleExpanded,
        browsePreferenceOptions.lifestyles,
        browsePreferences.lifestyles,
    );
    const renderBrowsePreferenceHorizontalList = (
        options: Array<{ label: string; selected: boolean }>,
        onToggle: (label: string) => void,
    ) => {
        return (
            <GestureHandlerScrollView
                scrollEnabled
                horizontal
                nestedScrollEnabled
                directionalLockEnabled
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={styles.browsePreferenceHorizontalScroll}
                contentContainerStyle={styles.browsePreferenceHorizontalContent}
            >
                {options.map((option, index) => (
                    <React.Fragment key={option.label}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={option.label}
                            accessibilityState={{ selected: option.selected, disabled: !browsePreferencesLoaded }}
                            disabled={!browsePreferencesLoaded}
                            onPress={() => onToggle(option.label)}
                            style={styles.browsePreferenceHorizontalOption}
                        >
                            <Text variant="caption" color={CREAM} numberOfLines={1} style={styles.browsePreferenceOptionText}>{option.label}</Text>
                            {option.selected ? <Ionicons name="checkmark" size={14} color={GOLD} /> : null}
                        </Pressable>
                        {index < options.length - 1 ? (
                            <Text variant="caption" color="rgba(248,220,198,0.48)" style={styles.browsePreferenceOptionSeparator}>·</Text>
                        ) : null}
                    </React.Fragment>
                ))}
            </GestureHandlerScrollView>
        );
    };
    const handlePartnerSearchChange = (value: string) => {
        if (partnerSearchLock.current) return;
        partnerSearchQueryRef.current = value;
        setPartnerSearchQuery(value);
        setPartnerSearchError(false);
        if (value.trim().length === 1) {
            partnerSearchGeneration.current += 1;
            feedVersion.current += 1;
            pageLoadLock.current = false;
            setProfiles([]);
            setDeckIndex(0);
            feedExhausted.current = true;
        }
    };
    const refreshAfterDashboardFiltersChange = (filters: DashboardDiscoveryFilters) => {
        partnerSearchGeneration.current += 1;
        partnerSearchLock.current = false;
        partnerSearchQueryRef.current = '';
        setPartnerSearchQuery('');
        setPartnerSearchLoading(false);
        setPartnerSearchError(false);
        invalidateFeedRequests();
        skipAutoRefresh.current = true;
        setProfiles([]);
        setDeckIndex(0);
        setIsLoadingProfiles(true);
        const refresh = refreshFeed(undefined, selectedDiscoveryMode, filters, savedIntentRef.current, 'refresh');
        const requestVersion = feedVersion.current;
        void refresh
            .catch(error => {
                if (isCurrentDiscoveryRequest(requestVersion, feedVersion.current)) {
                    setDiscoveryRefreshError(error instanceof Error ? error.message : 'Unable to refresh discovery.');
                }
            })
            .finally(() => {
                if (isCurrentDiscoveryRequest(requestVersion, feedVersion.current)) setIsLoadingProfiles(false);
            });
    };
    const returnToNormalFeed = useCallback(() => {
        onReturnToNormalFeed?.();
        setProfiles([]);
        setDeckIndex(0);
        feedPage.current = 0;
        feedExhausted.current = false;
        skipAutoRefresh.current = true;
        setIsLoadingProfiles(true);
        void refreshFeed(partnerSearchQuery.trim() || undefined).catch(error => {
            Alert.alert('Unable to load the normal feed', error instanceof Error ? error.message : 'Please try again.');
        }).finally(() => setIsLoadingProfiles(false));
    }, [onReturnToNormalFeed, partnerSearchQuery, refreshFeed, setDeckIndex]);
    const loadMatches = useCallback(async () => {
        const requestId = ++matchRequestId.current;
        try {
            const rows: DiscoveryMatch[] = await getDiscoveryMatches();
            if (requestId !== matchRequestId.current) return;
            setMutualMatches(rows.map(row => ({ ...row, image: getDiscoveryPhotoUrl(row.image), distance: row.distanceBand ?? 'Distance hidden' })));
            matchesLoaded.current = true;
        } catch (error) {
            if (requestId === matchRequestId.current) setMatchesError(error instanceof Error ? error.message : 'Unable to load your matches.');
        } finally {
            if (requestId === matchRequestId.current) {
                setMatchesLoading(false);
                setMatchesRefreshing(false);
            }
        }
    }, []);
    const refreshMatches = () => {
        setMatchesError('');
        if (matchesLoaded.current) setMatchesRefreshing(true);
        else setMatchesLoading(true);
        void loadMatches();
    };
    useEffect(() => {
        if (!notificationVisible) return;
        socialDrawerProgress.setValue(0);
        const animation = Animated.timing(socialDrawerProgress, {
            toValue: 1,
            duration: 260,
            useNativeDriver: true,
        });
        animation.start();
        return () => animation.stop();
    }, [notificationVisible, socialDrawerProgress]);
    const closeSocialDrawer = useCallback(() => {
        Animated.timing(socialDrawerProgress, { toValue: 0, duration: 210, useNativeDriver: true })
            .start(({ finished }) => { if (finished) setNotificationVisible(false); });
    }, [socialDrawerProgress]);
    const socialDrawerPanResponder = useMemo(() => PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => gesture.dx > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2,
        onPanResponderMove: (_event, gesture) => {
            if (gesture.dx > 0) socialDrawerProgress.setValue(Math.max(0, 1 - gesture.dx / notificationDrawerWidth));
        },
        onPanResponderRelease: (_event, gesture) => {
            if (gesture.dx > notificationDrawerWidth * 0.24 || gesture.vx > 0.7) {
                closeSocialDrawer();
            } else {
                Animated.spring(socialDrawerProgress, { toValue: 1, useNativeDriver: true, damping: 22, stiffness: 190 }).start();
            }
        },
        onPanResponderTerminate: () => {
            Animated.spring(socialDrawerProgress, { toValue: 1, useNativeDriver: true, damping: 22, stiffness: 190 }).start();
        },
    }), [closeSocialDrawer, notificationDrawerWidth, socialDrawerProgress]);
    const socialDrawerBackdropOpacity = socialDrawerProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.58] });
    const socialDrawerTranslateX = socialDrawerProgress.interpolate({ inputRange: [0, 1], outputRange: [notificationDrawerWidth, 0] });
    useEffect(() => {
        let active = true;
        let initialContextVersion = feedVersion.current;
        const convert = (row: DiscoveryProfile): Profile => ({
            ...row,
            image: getDiscoveryPhotoUrl(row.image),
            distance: initialDiscoverySearch
                ? getSearchDistanceLabel(row, initialDiscoverySearch.referenceCoordinates)
                : row.distanceBand ?? 'Distance hidden',
        });
        void getVideoAccessHeaders().then(headers => { if (active) setImageHeaders(headers); }).catch(() => undefined);
        void getBrowsePreferences().then(response => {
            if (!active) return;
            browsePreferencesRef.current = response.preferences;
            setBrowsePreferences(response.preferences);
            setBrowsePreferenceOptions({
                interests: response.availableOptions?.interests?.length ? response.availableOptions.interests : PROFILE_BROWSE_PREFERENCE_OPTIONS.interests,
                lifestyles: response.availableOptions?.lifestyles?.length ? response.availableOptions.lifestyles : PROFILE_BROWSE_PREFERENCE_OPTIONS.lifestyles,
            });
            setBrowsePreferencesLoaded(true);
        }).catch(() => {
            if (active) setBrowsePreferencesLoaded(true);
        });
        void Promise.resolve().then(async () => {
            if (!active) return;
            if (initialDiscoverySearch !== undefined) {
                const profiles = uniqueDiscoveryProfiles(initialDiscoverySearch.profiles);
                setProfiles(profiles.map(convert));
                feedPage.current = 0;
                feedExhausted.current = true;
                setDeckIndex(0);
                return;
            }
            initialContextVersion = feedVersion.current;
            const [modes, savedIntents] = await Promise.all([
                getDiscoveryModes().catch(() => null),
                getDatingIntents().catch(() => null),
            ]);
            if (!active || initialContextVersion !== feedVersion.current) return;
            if (!savedIntents) throw new Error('Your saved dating intent could not be loaded. Please try again.');
            const preferredIntent = SEARCH_INTENT_OPTIONS.find(option => option.title === activeSearchIntent)?.id;
            let savedIntent = resolveSavedDashboardIntent(savedIntents.intents, preferredIntent);
            if (!savedIntent) {
                savedIntent = preferredIntent ?? DEFAULT_DISCOVERY_INTENT;
                const initialized = await saveDatingIntents([savedIntent]);
                if (!active || initialContextVersion !== feedVersion.current) return;
                if (!initialized.intents.includes(savedIntent)) throw new Error('Your default dating intent was not confirmed. Please try again.');
            }
            savedIntentRef.current = savedIntent;
            const savedIntentChoice = SEARCH_INTENT_OPTIONS.find(option => option.id === savedIntent);
            if (savedIntentChoice) setSelectedSearchIntent(savedIntentChoice.title);
            const preferredMode = modes?.mode ?? modeId(selectedDiscoveryMode) ?? 'algorithmic';
            const savedMode = preferredMode === 'kismat' ? 'algorithmic' : preferredMode;
            if (preferredMode === 'kismat') await saveDiscoveryModes('algorithmic');
            if (!active || initialContextVersion !== feedVersion.current) return;
            setSelectedDiscoveryMode(modeTitle(savedMode));
            selectedDiscoveryModeRef.current = modeTitle(savedMode);
            onDiscoveryModeChange?.(modeTitle(savedMode));
            const feed = await startDiscoveryFeedSnapshot({
                mode: savedMode,
                intent: savedIntent,
                pageSize: DISCOVERY_FEED_PAGE_SIZE,
                filters: feedFilters,
                action: 'resume',
                requestId: newFeedRequestId(),
            });
            if (active && initialContextVersion === feedVersion.current) {
                activeSnapshotIdRef.current = feed.snapshotId;
                positionRequestVersion.current += 1;
                setActiveSnapshotId(feed.snapshotId);
                feedCursor.current = feed.nextCursor;
                feedPositionRevision.current = feed.positionRevision;
                const profiles = profilesForDiscoveryMode(feed.profiles, savedMode);
                setProfiles(profiles.map(convert));
                feedPage.current = 0;
                feedExhausted.current = feed.exhausted;
                setDeckIndex(0);
            }
        }).catch(error => {
            if (active && initialContextVersion === feedVersion.current) Alert.alert('Unable to load discovery', error instanceof Error ? error.message : 'Please try again.');
        }).finally(() => {
            if (!active) return;
            if (initialContextVersion === feedVersion.current) skipAutoRefresh.current = true;
            if (!modeChangeLock.current) setIsLoadingProfiles(false);
        });
        void getDiscoveryStats().then(value => { if (active) setDiscoveryStats(value); }).catch(() => undefined);
        void getDiscoveryNotifications().then(value => { if (active) setNotificationRows(value); }).catch(() => undefined);
        // Matches already start in their loading state; this updates only after the API promise settles.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void loadMatches();
        void getDiscoverySaved().then(value => { if (active) setSavedProfiles(value.map(profile => profile.id)); }).catch(() => undefined);
        return () => { active = false; matchRequestId.current += 1; };
    // Initial feed and supporting lists load once; mode/query refreshes use the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => {
        if (isLoadingProfiles) return;
        if (skipAutoRefresh.current) { skipAutoRefresh.current = false; return; }
        if (initialDiscoverySearch) return;
        const query = partnerSearchQuery.trim();
        if (query.length === 1) return;
        const timer = setTimeout(() => { void refreshFeed(query || undefined).catch(() => undefined); }, query ? 650 : 350);
        return () => clearTimeout(timer);
    }, [partnerSearchQuery, selectedDiscoveryMode, isLoadingProfiles, refreshFeed, initialDiscoverySearch]);

    const selectMode = async (mode: DiscoveryMode, keepDropdownOpen = false) => {
        if (modeChangeLock.current) return;
        modeChangeLock.current = true;
        const title = modeTitle(mode);
        const changed = title !== selectedDiscoveryMode;
        try {
            await saveDiscoveryModes(mode);
        } catch (error) {
            Alert.alert('Unable to save discovery mode', error instanceof Error ? error.message : 'Please try again.');
            modeChangeLock.current = false;
            return;
        }
        if (changed) {
            skipAutoRefresh.current = true;
            invalidateFeedRequests();
            setProfiles([]);
            setDeckIndex(0);
            setCarouselReady(false);
            setIsLoadingProfiles(true);
            setIsDiscoveryRefreshing(true);
            setDiscoveryRefreshError('');
        }
        selectedDiscoveryModeRef.current = title;
        setSelectedDiscoveryMode(title);
        onDiscoveryModeChange?.(title);
        if (!keepDropdownOpen) setDiscoveryDropdownVisible(false);
        try {
            await refreshFeed(partnerSearchQuery.trim() || undefined, title);
        } catch (error) {
            if (mode === 'browse') setBrowsePreferencesExpanded(false);
            setDiscoveryRefreshError(error instanceof Error ? error.message : 'Please try again.');
            Alert.alert('Unable to refresh discovery', error instanceof Error ? error.message : 'Please try again.');
        } finally {
            if (changed) {
                setIsLoadingProfiles(false);
                setIsDiscoveryRefreshing(false);
            }
            modeChangeLock.current = false;
        }
    };

    const refreshDiscoveryFeed = async () => {
        if (modeChangeLock.current || isLoadingProfiles || isDiscoveryRefreshing) return;
        skipAutoRefresh.current = true;
        invalidateFeedRequests();
        setProfiles([]);
        setDeckIndex(0);
        setCarouselReady(false);
        setIsLoadingProfiles(true);
        setIsDiscoveryRefreshing(true);
        setDiscoveryRefreshError('');
        const mode = modeId(selectedDiscoveryMode);
        const refreshSnapshot = mode === 'algorithmic' || mode === 'browse';
        if (refreshSnapshot && partnerSearchQuery.trim()) setPartnerSearchQuery('');
        const refresh = refreshFeed(
            refreshSnapshot ? undefined : partnerSearchQuery.trim() || undefined,
            selectedDiscoveryMode,
            feedFilters,
            savedIntentRef.current,
            'refresh',
        );
        const requestVersion = feedVersion.current;
        try {
            await refresh;
        } catch (error) {
            if (isCurrentDiscoveryRequest(requestVersion, feedVersion.current)) {
                setDiscoveryRefreshError(error instanceof Error ? error.message : 'Please try again.');
            }
        } finally {
            if (isCurrentDiscoveryRequest(requestVersion, feedVersion.current)) {
                setIsLoadingProfiles(false);
                setIsDiscoveryRefreshing(false);
            }
        }
    };

    const showSocialPanel = async (panel: SocialPanel) => {
        setSocialPanel(panel); setNotificationVisible(true); setSocialError('');
        if (panel === 'matches') {
            setSocialBusy(false);
            refreshMatches();
            return;
        }
        setSocialBusy(true);
        try {
            if (panel === 'chocolates') setIncomingChocolates(await getIncomingDiscoveryChocolates());
            if (panel === 'notifications') setNotificationRows(await getDiscoveryNotifications());
            if (panel === 'savedProfiles') {
                const profiles = await getDiscoverySaved(0, SAVED_PROFILES_PAGE_SIZE);
                setSavedSocialProfiles(profiles);
                setSavedSocialPage(0);
                setSavedSocialHasMore(profiles.length === SAVED_PROFILES_PAGE_SIZE);
                setSavedSocialLoadError('');
            }
        } catch (error) { setSocialError(error instanceof Error ? error.message : 'Unable to load this list.'); }
        finally { setSocialBusy(false); }
    };

    const loadMoreSavedSocialProfiles = async () => {
        if (savedSocialLoadingMore || !savedSocialHasMore) return;
        const nextPage = savedSocialPage + 1;
        setSavedSocialLoadingMore(true);
        setSavedSocialLoadError('');
        try {
            const profiles = await getDiscoverySaved(nextPage, SAVED_PROFILES_PAGE_SIZE);
            setSavedSocialProfiles(current => {
                const existing = new Set(current.map(profile => profile.id));
                return [...current, ...profiles.filter(profile => !existing.has(profile.id))];
            });
            setSavedSocialPage(nextPage);
            setSavedSocialHasMore(profiles.length === SAVED_PROFILES_PAGE_SIZE);
        } catch (error) {
            setSavedSocialLoadError(error instanceof Error ? error.message : 'More saved profiles could not be loaded.');
        } finally {
            setSavedSocialLoadingMore(false);
        }
    };

    const unsaveSocialProfile = async (profile: DiscoveryProfile) => {
        if (savedSocialRemovingId) return;
        setSavedSocialRemovingId(profile.id);
        setSavedSocialLoadError('');
        try {
            await removeSavedDiscoveryProfile(profile.id);
            setSavedSocialProfiles(current => current.filter(row => row.id !== profile.id));
            setSavedProfiles(current => current.filter(id => id !== profile.id));
        } catch (error) {
            setSavedSocialLoadError(error instanceof Error ? error.message : 'This profile could not be removed.');
        } finally {
            setSavedSocialRemovingId(null);
        }
    };

    useEffect(() => {
        if (!resumeSocialPanel) return;
        const frame = requestAnimationFrame(() => {
            void showSocialPanel(resumeSocialPanel);
            onSocialPanelResumeConsumed?.();
        });
        return () => cancelAnimationFrame(frame);
        // showSocialPanel is intentionally captured for this one-time navigation return.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resumeSocialPanel, onSocialPanelResumeConsumed]);

    useEffect(() => {
        if (!restoreSavedSocialScrollRef.current || socialPanel !== 'savedProfiles' || savedSocialProfiles.length === 0) return;
        const frame = requestAnimationFrame(() => {
            savedSocialScrollRef.current?.scrollTo({ y: savedProfilesScrollPosition, animated: false });
            restoreSavedSocialScrollRef.current = false;
        });
        return () => cancelAnimationFrame(frame);
    }, [savedProfilesScrollPosition, savedSocialProfiles.length, socialPanel]);

    const unmatch = async (match: Profile) => {
        if (!match.matchId || unmatchingMatchIdsRef.current.has(match.matchId)) return;
        const matchId = match.matchId;
        unmatchingMatchIdsRef.current.add(matchId);
        setUnmatchingMatchIds(current => [...current, matchId]);
        try {
            await unmatchDiscoveryProfile(matchId);
            matchRequestId.current += 1;
            matchesLoaded.current = true;
            setMatchesLoading(false);
            setMatchesRefreshing(false);
            setMutualMatches(current => current.filter(row => row.matchId !== matchId));
            setDiscoveryStats(current => current ? { ...current, matches: Math.max(0, current.matches - 1) } : current);
        } catch (error) {
            Alert.alert('Unable to unmatch', error instanceof Error ? error.message : 'Please try again.');
        } finally {
            unmatchingMatchIdsRef.current.delete(matchId);
            setUnmatchingMatchIds(current => current.filter(id => id !== matchId));
        }
    };

    const confirmUnmatch = (match: Profile) => {
        if (!match.matchId || unmatchingMatchIdsRef.current.has(match.matchId)) return;
        Alert.alert('Unmatch?', `Remove ${match.name} from your Matches list?`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Unmatch', style: 'destructive', onPress: () => { void unmatch(match); } },
        ]);
    };

    const applyFeedFilters = () => {
        if (modeChangeLock.current) return;
        const minAge = filterMinAge.trim() ? Number(filterMinAge) : undefined;
        const maxAge = filterMaxAge.trim() ? Number(filterMaxAge) : undefined;
        if ((minAge !== undefined && (!Number.isInteger(minAge) || minAge < 18 || minAge > 100)) ||
            (maxAge !== undefined && (!Number.isInteger(maxAge) || maxAge < 18 || maxAge > 100)) ||
            (minAge !== undefined && maxAge !== undefined && minAge > maxAge)) {
            Alert.alert('Check age range', 'Choose whole-number ages from 18 to 100, with the minimum no higher than the maximum.');
            return;
        }
        onDashboardFiltersInvoked?.();
        const nextFilters = {
            ...(minAge !== undefined ? { minAge } : {}),
            ...(maxAge !== undefined ? { maxAge } : {}),
        };
        setFeedFilters(nextFilters);
        onDiscoveryFiltersChange?.(nextFilters);
        setFilterVisible(false);
        refreshAfterDashboardFiltersChange(nextFilters);
    };

    const clearFeedFilters = () => {
        if (modeChangeLock.current) return;
        onDashboardFiltersInvoked?.();
        setFilterMinAge('');
        setFilterMaxAge('');
        setFeedFilters({});
        onDiscoveryFiltersChange?.({});
        setFilterVisible(false);
        refreshAfterDashboardFiltersChange({});
    };

    const openFeature = (feature: string) => {
        setDrawerVisible(false);

        if (feature === 'Home') {
            setActiveTab('Home');
            return;
        }

        if (feature === 'Kismat' || feature === 'KISMAT' || feature === 'Kismat Connect') {
            onOpenKismat?.(modeId(selectedDiscoveryMode) === 'kismat' ? 'algorithmic' : modeId(selectedDiscoveryMode) ?? 'algorithmic', feedFilters);
            return;
        }

        if (feature === 'Matches') {
            void showSocialPanel('matches');
            return;
        }
        if (feature === 'Likes' || feature === 'Chocolate') { void showSocialPanel('chocolates'); return; }
        if (feature === 'Saved Profiles') { onOpenSavedProfiles?.(); return; }

        if (feature === 'Privacy Controls') { onOpenPrivacyLock?.(); return; }
        if (feature === 'Video Verification') { onOpenVideoVerification?.(); return; }

        if (feature === 'Log Out') {
            Alert.alert('Log out', 'Connect this action to authentication when available.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Continue', onPress: () => onLogout?.() },
            ]);
            return;
        }

        if (feature === 'Profile' || feature === 'My Profile') {
            setActiveTab('Home');
            onOpenProfile?.();
            return;
        }

        Alert.alert(
            feature,
            'This feature is planned for CHOCOLATE. Its screen and backend integration are pending.',
            [{ text: 'Got it' }],
        );
    };

    const visibleProfiles = filterPassedProfiles(profiles, passedProfileIds);
    const deckSize = visibleProfiles.length;
    const safeIndex = deckSize ? deckIndex % deckSize : 0;
    const current = deckSize ? visibleProfiles[safeIndex] : undefined;
    const carouselProfiles = deckSize > 1
        ? [visibleProfiles[deckSize - 1], ...visibleProfiles, visibleProfiles[0]]
        : visibleProfiles;
    const loadNextPage = async () => {
        if (partnerSearchQuery.trim() || pageLoadLock.current || feedExhausted.current || modeId(selectedDiscoveryMode) === 'kismat' || modeChangeLock.current || browsePreferencesSaving || isLoadingProfiles) return;
        const mode = modeId(selectedDiscoveryMode);
        if (!mode) return;
        pageLoadLock.current = true;
        const version = feedVersion.current;
        const nextPage = feedPage.current + 1;
        try {
            const snapshotId = activeSnapshotId;
            const cursor = feedCursor.current;
            if (!snapshotId || !cursor) {
                feedExhausted.current = true;
                return;
            }
            const response = await continueDiscoveryFeedSnapshot(snapshotId, cursor);
            if (!isCurrentDiscoveryRequest(version, feedVersion.current)) return;
            const mapped = profilesForDiscoveryMode(response.profiles, mode).map(row => ({ ...row, image: getDiscoveryPhotoUrl(row.image), distance: row.distanceBand ?? 'Distance hidden' }));
            setProfiles(currentProfiles => appendUniqueDiscoveryProfiles(currentProfiles, mapped));
            feedCursor.current = response.nextCursor;
            feedPositionRevision.current = Math.max(feedPositionRevision.current, response.positionRevision);
            feedPage.current = nextPage;
            if (response.exhausted || !response.nextCursor) feedExhausted.current = true;
        } catch (error) {
            Alert.alert('Unable to load more profiles', error instanceof Error ? error.message : 'Please try again.');
        } finally { if (isCurrentDiscoveryRequest(version, feedVersion.current)) pageLoadLock.current = false; }
    };
    useEffect(() => {
        if (!activeSnapshotId || !current?.id || current.compatibilityPercentage === undefined) return;
        const requestVersion = ++positionRequestVersion.current;
        const revision = Math.max(feedPositionRevision.current + 1, requestVersion);
        feedPositionRevision.current = revision;
        const requestedSnapshotId = activeSnapshotId;
        void updateDiscoveryFeedSnapshotPosition(requestedSnapshotId, current.id, revision)
            .then(result => {
                if (requestedSnapshotId === activeSnapshotIdRef.current && requestVersion === positionRequestVersion.current) {
                    feedPositionRevision.current = Math.max(feedPositionRevision.current, result.positionRevision);
                }
            })
            .catch(() => undefined);
    }, [activeSnapshotId, current?.id, current?.compatibilityPercentage]);
    useEffect(() => {
        if (!isLoadingProfiles && profiles.length > 0 && deckIndex >= profiles.length - 5) void loadNextPage();
    // Page fetch is intentionally triggered when the active card approaches the loaded tail.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deckIndex, profiles.length, isLoadingProfiles, selectedDiscoveryMode, partnerSearchQuery]);
    const performAction = async (profile: Profile, action: 'LIKE' | 'CHOCOLATE' | 'VIEW') => {
        if (action === 'VIEW') {
            onOpenOtherProfile?.(profile.id, profile.cardMarker === 'Ⓢ');
            void recordProfileAction(profile.id, 'VIEW').catch(() => undefined);
            return;
        }
        if (actionLock.current) return;
        actionLock.current = true; setProfileActionBusy(true);
        try {
            const result = await recordProfileAction(profile.id, action);
            if (action === 'LIKE') {
                setLikedProfiles(current => current.includes(profile.id) ? current : [...current, profile.id]);
                setSavedProfiles(current => current.includes(profile.id) ? current : [...current, profile.id]);
                setDeckIndex(index => index + 1);
            }
            if (action === 'CHOCOLATE') {
                setChocolateSentProfiles(current => current.includes(profile.id) ? current : [...current, profile.id]);
                setDeckIndex(index => index + 1);
                if (result.mutualMatch) {
                    const matches = await getDiscoveryMatches();
                    setMutualMatches(matches.map(row => ({ ...row, image: getDiscoveryPhotoUrl(row.image), distance: row.distanceBand ?? 'Distance hidden' })));
                    Alert.alert('Mutual Chocolate', `You and ${profile.name} sent Chocolate to each other. You have a match.`);
                } else {
                    Alert.alert('Chocolate sent', `Your Chocolate to ${profile.name} is pending until they respond.`);
                }
            }
        } catch (error) { Alert.alert('Action not saved', error instanceof Error ? error.message : 'Please try again.'); }
        finally { actionLock.current = false; setProfileActionBusy(false); }
    };

    const handleLike = (profile: Profile) => { void performAction(profile, 'LIKE'); };
    const handleChocolate = (profile: Profile) => { void performAction(profile, 'CHOCOLATE'); };
    const respondToChocolate = async (profile: IncomingDiscoveryChocolate) => {
        if (actionLock.current) return;
        actionLock.current = true;
        setRespondingToChocolateId(profile.id);
        try {
            const result = await recordProfileAction(profile.id, 'CHOCOLATE');
            setIncomingChocolates(current => current.filter(row => row.id !== profile.id));
            if (result.mutualMatch) {
                const matches = await getDiscoveryMatches();
                setMutualMatches(matches.map(row => ({ ...row, image: getDiscoveryPhotoUrl(row.image), distance: row.distanceBand ?? 'Distance hidden' })));
                Alert.alert('Mutual Chocolate', `You and ${profile.name} sent Chocolate to each other. You have a match.`);
            }
            setNotificationRows(await getDiscoveryNotifications());
        } catch (error) {
            Alert.alert('Chocolate not sent', error instanceof Error ? error.message : 'Please try again.');
        } finally {
            setRespondingToChocolateId(null);
            actionLock.current = false;
        }
    };
    const toggleSaved = async (profile: Profile) => {
        if (actionLock.current) return;
        actionLock.current = true;
        try {
            const wasSaved = savedProfiles.includes(profile.id);
            if (wasSaved) await removeSavedDiscoveryProfile(profile.id); else await saveDiscoveryProfile(profile.id);
            setSavedProfiles(current => wasSaved ? current.filter(id => id !== profile.id) : [...current, profile.id]);
        } catch (error) { Alert.alert('Unable to save profile', error instanceof Error ? error.message : 'Please try again.'); }
        finally { actionLock.current = false; }
    };

    useEffect(() => {
        if (deckSize > 1 && !carouselReady) {
            requestAnimationFrame(() => {
                carouselRef.current?.scrollTo({ x: CARD_SNAP_INTERVAL, animated: false });
                setCarouselReady(true);
            });
        }
    }, [deckSize, carouselReady]);

    const resetDeck = async () => {
        try {
            await resetSyntheticDiscoveryImpressions();
            await refreshFeed(undefined, selectedDiscoveryMode, feedFilters, savedIntentRef.current, 'refresh');
        } catch (error) { Alert.alert('Unable to reset demo profiles', error instanceof Error ? error.message : 'Please try again.'); }
    };



    return (
        <GestureHandlerRootView style={styles.gestureHandlerRoot}>
        <SafeAreaView style={styles.screen} edges={['top']}>
            <StatusBar barStyle="light-content" backgroundColor={ESPRESSO} />
            <LinearGradient
                colors={['#2A160D', '#1D0E08', '#160905', '#211008']}
                locations={[0, 0.34, 0.72, 1]}
                start={{ x: 0.15, y: 0 }}
                end={{ x: 0.85, y: 1 }}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
            />

            {/* Header */}
            <LinearGradient
                colors={['#FFE6D2', 'rgba(248,220,198,0.82)', 'rgba(248,220,198,0.34)', 'rgba(248,220,198,0)']}
                locations={[0, 0.30, 0.68, 1]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.headerAmbientFade}
                pointerEvents="none"
            />
            <View style={styles.header}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open navigation menu"
                    onPress={() => setDrawerVisible(true)}
                    hitSlop={10}
                    style={styles.menuButton}
                >
                    <Ionicons name="menu-outline" size={29} color={COCOA} />
                </Pressable>

                <View style={styles.headerActions}>
                    <Pressable
                        style={styles.discoveryRefreshButton}
                        accessibilityRole="button"
                        accessibilityLabel="Refresh discovery"
                        hitSlop={8}
                        accessibilityState={{ disabled: isDiscoveryRefreshing || isLoadingProfiles, busy: isDiscoveryRefreshing }}
                        disabled={isDiscoveryRefreshing || isLoadingProfiles}
                        onPress={() => { void refreshDiscoveryFeed(); }}
                    >
                        {isDiscoveryRefreshing
                            ? <ActivityIndicator size="small" color={GOLD} />
                            : <Ionicons name="refresh-outline" size={18} color={GOLD} />}
                    </Pressable>

                    <Pressable accessibilityRole="button" accessibilityLabel="Notifications" onPress={() => void showSocialPanel('notifications')} style={styles.headerIcon}>
                        <Ionicons name="notifications-outline" size={23} color={COCOA} />
                        {notificationRows.some(item => !item.read) && <View style={styles.notificationDot} />}
                    </Pressable>

                </View>
            </View>

            <LinearGradient
                colors={['rgba(248,220,198,0)', 'rgba(248,220,198,0.34)', 'rgba(248,220,198,0.82)', '#F2C9A8']}
                locations={[0, 0.34, 0.72, 1]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.bottomAmbientFade}
                pointerEvents="none"
            />

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                {/* Context pills — what you're looking for, and how */}
                <View style={styles.contextPillsRow}>
                    <View style={[
                        styles.intentDropdownAnchor,
                        { width: discoveryPillWidth },
                    ]}>
                        <Pressable
                            disabled={isDiscoveryRefreshing}
                            style={styles.contextPill}
                            onPress={() => {
                                setFilterVisible(false);
                                setBrowsePreferencesExpanded(false);
                                setDiscoveryDropdownVisible(false);
                                setIntentDropdownVisible((visible) => !visible);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Looking for: ${selectedSearchIntent}. Show search intents`}
                            accessibilityState={{ expanded: intentDropdownVisible }}
                        >
                            <LinearGradient
                                colors={['#2B1A12', '#21140E', ESPRESSO]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={StyleSheet.absoluteFill}
                                pointerEvents="none"
                            />
                            <Ionicons name="heart-outline" size={13} color={CREAM} />
                            <Text variant="label" color={CREAM} numberOfLines={2} style={styles.contextText}>
                                {selectedSearchIntent}
                            </Text>
                            <Ionicons name={intentDropdownVisible ? 'chevron-up' : 'chevron-down'} size={12} color={GOLD} />
                        </Pressable>

                        {intentDropdownVisible && (
                            <>
                                <Pressable
                                    style={styles.intentDropdownDismiss}
                                    onPress={() => setIntentDropdownVisible(false)}
                                    accessibilityRole="button"
                                    accessibilityLabel="Close search intent menu"
                                />
                                <View style={styles.intentDropdown}>
                                    <LinearGradient
                                        colors={['#2B1A12', '#21140E', ESPRESSO]}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 1 }}
                                        style={StyleSheet.absoluteFill}
                                        pointerEvents="none"
                                    />
                                    {SEARCH_INTENT_OPTIONS.map((option) => {
                                        const selected = selectedSearchIntent === option.title;
                                        return (
                                            <Pressable
                                                key={option.id}
                                                style={[styles.intentDropdownOption, selected && styles.intentDropdownOptionSelected]}
                                                onPress={() => {
                                                    if (modeChangeLock.current) return;
                                                    void (async () => {
                                                        modeChangeLock.current = true;
                                                        try {
                                                            const response = await saveDatingIntents([option.id]);
                                                            if (!response.intents.includes(option.id)) throw new Error('The selected dating intent was not confirmed.');
                                                            savedIntentRef.current = option.id;
                                                            setSelectedSearchIntent(option.title);
                                                            setIntentDropdownVisible(false);

                                                            if (!partnerSearchQueryRef.current.trim() && !initialDiscoverySearch) {
                                                                invalidateFeedRequests();
                                                                setProfiles([]);
                                                                setDeckIndex(0);
                                                                setCarouselReady(false);
                                                                setDiscoveryRefreshError('');
                                                                skipAutoRefresh.current = true;
                                                                setIsLoadingProfiles(true);
                                                                setIsDiscoveryRefreshing(true);
                                                                try {
                                                                    await refreshFeed(undefined, selectedDiscoveryMode);
                                                                } catch (error) {
                                                                    setDiscoveryRefreshError(error instanceof Error ? error.message : 'Please try again.');
                                                                    Alert.alert('Unable to refresh discovery', error instanceof Error ? error.message : 'Please try again.');
                                                                } finally {
                                                                    setIsLoadingProfiles(false);
                                                                    setIsDiscoveryRefreshing(false);
                                                                }
                                                            }
                                                        } catch (error) {
                                                            Alert.alert('Unable to save search intent', error instanceof Error ? error.message : 'Please try again.');
                                                        } finally {
                                                            modeChangeLock.current = false;
                                                        }
                                                    })();
                                                }}
                                                accessibilityRole="button"
                                                accessibilityState={{ selected }}
                                            >
                                                <Ionicons name={option.icon} size={15} color={CREAM} />
                                                <Text variant="label" color={CREAM} style={styles.intentDropdownOptionText}>
                                                    {option.title}
                                                </Text>
                                                {selected && <Ionicons name="checkmark" size={15} color={GOLD} />}
                                            </Pressable>
                                        );
                                    })}
                                </View>
                            </>
                        )}
                    </View>

                    <View style={[
                        styles.discoveryDropdownAnchor,
                        { width: discoveryPillWidth },
                    ]}>
                        <Pressable
                            disabled={isDiscoveryRefreshing}
                            style={styles.contextPill}
                            onPress={() => {
                                setFilterVisible(false);
                                setIntentDropdownVisible(false);
                                if (discoveryDropdownVisible) setBrowsePreferencesExpanded(false);
                                setDiscoveryDropdownVisible((visible) => !visible);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Discovery mode: ${selectedDiscoveryMode}. Show discovery modes`}
                            accessibilityState={{ expanded: discoveryDropdownVisible }}
                        >
                            <LinearGradient
                                colors={['#2B1A12', '#21140E', ESPRESSO]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={StyleSheet.absoluteFill}
                                pointerEvents="none"
                            />
                            <Ionicons name="compass-outline" size={13} color={CREAM} />
                            <Text variant="label" color={CREAM} numberOfLines={2} style={styles.contextText}>
                                {selectedDiscoveryMode}
                            </Text>
                            <Ionicons name={discoveryDropdownVisible ? 'chevron-up' : 'chevron-down'} size={12} color={GOLD} />
                        </Pressable>

                        {discoveryDropdownVisible && (
                            <>
                                <Pressable
                                    style={styles.discoveryDropdownDismiss}
                                    onPress={() => {
                                        setBrowsePreferencesExpanded(false);
                                        setDiscoveryDropdownVisible(false);
                                    }}
                                    accessibilityRole="button"
                                    accessibilityLabel="Close discovery mode menu"
                                />
                                <View style={[styles.discoveryDropdown, discoveryDropdownLayout]}>
                                    <LinearGradient
                                        colors={['#2B1A12', '#21140E', ESPRESSO]}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 1 }}
                                        style={StyleSheet.absoluteFill}
                                        pointerEvents="none"
                                    />
                                    <ScrollView
                                        style={styles.discoveryDropdownScroll}
                                        contentContainerStyle={styles.discoveryDropdownContent}
                                        showsVerticalScrollIndicator={false}
                                        keyboardShouldPersistTaps="handled"
                                        nestedScrollEnabled
                                    >
                                        {DISCOVERY_MODE_OPTIONS.map((option) => {
                                            const selected = selectedDiscoveryMode === option.title;
                                            const isBrowse = option.id === 'browse';
                                            return (
                                                <View key={option.id}>
                                                    <Pressable
                                                        style={[styles.intentDropdownOption, selected && styles.discoveryDropdownOptionSelected]}
                                                        onPress={() => {
                                                            if (isBrowse) {
                                                                if (selected) {
                                                                    setBrowsePreferencesExpanded(expanded => !expanded);
                                                                } else {
                                                                    setBrowsePreferencesExpanded(true);
                                                                    void selectMode('browse', true);
                                                                }
                                                                return;
                                                            }
                                                            setBrowsePreferencesExpanded(false);
                                                            void selectMode('algorithmic');
                                                        }}
                                                        accessibilityRole="button"
                                                        accessibilityState={{ selected, ...(isBrowse ? { expanded: browsePreferencesExpanded } : {}) }}
                                                    >
                                                        <Ionicons name={option.icon} size={15} color={CREAM} />
                                                        <Text variant="label" color={CREAM} style={styles.intentDropdownOptionText}>
                                                            {option.title}
                                                        </Text>
                                                        {isBrowse && browsePreferencesSaving ? <ActivityIndicator size="small" color={GOLD} /> : null}
                                                        {isBrowse ? <Ionicons name={browsePreferencesExpanded ? 'chevron-up' : 'chevron-down'} size={14} color={GOLD} /> : null}
                                                        {selected && !isBrowse && <Ionicons name="checkmark" size={15} color={GOLD} />}
                                                    </Pressable>
                                                    {isBrowse && browsePreferencesExpanded ? (
                                                        <View style={styles.browsePreferencesSubmenu}>
                                                            <View style={styles.browsePreferenceSection}>
                                                                <Pressable
                                                                    style={styles.browsePreferenceHeading}
                                                                    accessibilityRole="button"
                                                                    accessibilityState={{ expanded: browseInterestsExpanded }}
                                                                    onPress={() => setBrowseInterestsExpanded(expanded => !expanded)}
                                                                >
                                                                    <Text variant="caption" color={GOLD}>Interests</Text>
                                                                    <Ionicons name={browseInterestsExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={GOLD} />
                                                                </Pressable>
                                                                {browseInterestsExpanded ? (
                                                                    renderBrowsePreferenceHorizontalList(visibleBrowseInterests, toggleBrowseInterest)
                                                                ) : null}
                                                            </View>
                                                            <View style={styles.browsePreferenceSection}>
                                                                <Pressable
                                                                    style={styles.browsePreferenceHeading}
                                                                    accessibilityRole="button"
                                                                    accessibilityState={{ expanded: browseLifestyleExpanded }}
                                                                    onPress={() => setBrowseLifestyleExpanded(expanded => !expanded)}
                                                                >
                                                                    <Text variant="caption" color={GOLD}>Lifestyle</Text>
                                                                    <Ionicons name={browseLifestyleExpanded ? 'chevron-up' : 'chevron-down'} size={13} color={GOLD} />
                                                                </Pressable>
                                                                {browseLifestyleExpanded ? (
                                                                    renderBrowsePreferenceHorizontalList(visibleBrowseLifestyles, toggleBrowseLifestyle)
                                                                ) : null}
                                                            </View>
                                                        </View>
                                                    ) : null}
                                                </View>
                                            );
                                        })}
                                    </ScrollView>
                                </View>
                            </>
                        )}
                    </View>
                    <View style={[styles.discoveryFiltersDropdownAnchor, { width: DASHBOARD_DISCOVERY_ACTION_WIDTH }]}>
                        <Pressable
                            style={styles.dashboardDiscoveryFiltersButton}
                            accessibilityRole="button"
                            accessibilityLabel="Dashboard discovery filters"
                            accessibilityState={{ expanded: filterVisible }}
                            onPress={() => {
                                setFilterMinAge(feedFilters.minAge?.toString() ?? '');
                                setFilterMaxAge(feedFilters.maxAge?.toString() ?? '');
                                setIntentDropdownVisible(false);
                                setDiscoveryDropdownVisible(false);
                                setBrowsePreferencesExpanded(false);
                                setFilterVisible(visible => !visible);
                            }}
                            hitSlop={8}
                        >
                            <LinearGradient
                                colors={['#2B1A12', '#21140E', ESPRESSO]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={StyleSheet.absoluteFill}
                                pointerEvents="none"
                            />
                            <Ionicons name="options-outline" size={20} color={GOLD} />
                        </Pressable>
                        {filterVisible && (
                            <>
                                <Pressable
                                    style={styles.discoveryFiltersDismiss}
                                    onPress={() => setFilterVisible(false)}
                                    accessibilityRole="button"
                                    accessibilityLabel="Close discovery filters"
                                />
                                <View style={[
                                    styles.discoveryDropdown,
                                    styles.discoveryFiltersDropdown,
                                    { width: discoveryFiltersDropdownWidth, left: DASHBOARD_DISCOVERY_ACTION_WIDTH - discoveryFiltersDropdownWidth },
                                ]}>
                                    <LinearGradient
                                        colors={['#2B1A12', '#21140E', ESPRESSO]}
                                        start={{ x: 0, y: 0 }}
                                        end={{ x: 1, y: 1 }}
                                        style={StyleSheet.absoluteFill}
                                        pointerEvents="none"
                                    />
                                    <ScrollView
                                        style={styles.discoveryFiltersScroll}
                                        contentContainerStyle={styles.discoveryFiltersContent}
                                        showsVerticalScrollIndicator={false}
                                        keyboardShouldPersistTaps="handled"
                                    >
                                        <View style={styles.filterDropdownTitleRow}>
                                            <Text variant="label" color={CREAM}>AGE FILTER</Text>
                                            <Pressable style={styles.filterDropdownClose} onPress={() => setFilterVisible(false)} accessibilityRole="button" accessibilityLabel="Close discovery filters">
                                                <Ionicons name="close" size={20} color={GOLD} />
                                            </Pressable>
                                        </View>
                                        <View style={styles.ageFilterRow}>
                                            <View style={styles.ageFilterField}>
                                                <Text variant="caption" color={GOLD}>MIN AGE</Text>
                                                <TextInput value={filterMinAge} onChangeText={setFilterMinAge} keyboardType="number-pad" maxLength={3} placeholder="18" placeholderTextColor="#AFA2BC" style={styles.ageFilterInput} />
                                            </View>
                                            <View style={styles.ageFilterField}>
                                                <Text variant="caption" color={GOLD}>MAX AGE</Text>
                                                <TextInput value={filterMaxAge} onChangeText={setFilterMaxAge} keyboardType="number-pad" maxLength={3} placeholder="Any" placeholderTextColor="#AFA2BC" style={styles.ageFilterInput} />
                                            </View>
                                        </View>
                                        <View style={styles.filterActions}>
                                            <Pressable style={styles.filterClearButton} onPress={clearFeedFilters} accessibilityRole="button">
                                                <Text variant="label" color={GOLD} style={styles.filterActionText}>CLEAR</Text>
                                            </Pressable>
                                            <Pressable style={styles.filterApply} onPress={applyFeedFilters} accessibilityRole="button">
                                                <Text variant="label" color={ESPRESSO} style={styles.filterActionText}>APPLY FILTERS</Text>
                                            </Pressable>
                                        </View>
                                    </ScrollView>
                                </View>
                            </>
                        )}
                    </View>
                </View>

                {discoveryRefreshError ? (
                    <View style={styles.discoveryRefreshError}>
                        <Text variant="caption" color={colors.moonlight.silver} style={styles.discoveryRefreshErrorText}>
                            Couldn’t refresh discovery. {discoveryRefreshError}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Retry discovery refresh"
                            disabled={isDiscoveryRefreshing}
                            onPress={() => { void refreshDiscoveryFeed(); }}
                            style={styles.discoveryRefreshRetry}
                        >
                            <Text variant="label" color={GOLD}>Retry</Text>
                        </Pressable>
                    </View>
                ) : null}

                {initialDiscoverySearch && (
                    <View style={styles.activeSearchBanner}>
                        <View style={styles.activeSearchCopy}>
                            <Ionicons name="location-outline" size={17} color={GOLD} />
                            <Text variant="label" color={CREAM} style={styles.activeSearchLabel}>
                                {initialDiscoverySearch.source === 'nearby' ? 'Nearby profiles' : 'Location Search profiles'}
                            </Text>
                        </View>
                        <Pressable
                            accessibilityRole="button"
                            onPress={returnToNormalFeed}
                            style={({ pressed }) => [styles.returnToFeedButton, pressed && styles.returnToFeedButtonPressed]}
                        >
                            <Text variant="label" color={GOLD} style={styles.returnToFeedText}>Return to normal feed</Text>
                        </Pressable>
                    </View>
                )}

                {/* Photo-led profile carousel */}
                {isLoadingProfiles ? (
                    <View style={styles.profilesLoadingState}>
                        <ActivityIndicator size="small" color={GOLD} />
                        <Text variant="bodySmall" color={colors.moonlight.silver}>Loading profiles…</Text>
                    </View>
                ) : current ? (
                    <View>
                        <ScrollView
                            ref={carouselRef}
                            style={styles.profileCarousel}
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            decelerationRate="fast"
                            // The content has equal side padding to centre each card.
                            // Snap to the padded item start; 'center' would apply a
                            // second alignment offset and shift the active card.
                            snapToAlignment="start"
                            snapToInterval={CARD_SNAP_INTERVAL}
                            disableIntervalMomentum
                            contentContainerStyle={styles.profileCarouselContent}
                            onMomentumScrollEnd={(event) => {
                                const trackIndex = Math.round(event.nativeEvent.contentOffset.x / CARD_SNAP_INTERVAL);
                                let nextIndex = trackIndex - 1;

                                // Seamlessly wrap the cloned edge cards back to the real track.
                                if (trackIndex === 0 && deckSize > 1) {
                                    carouselRef.current?.scrollTo({ x: deckSize * CARD_SNAP_INTERVAL, animated: false });
                                    nextIndex = deckSize - 1;
                                } else if (trackIndex === deckSize + 1 && deckSize > 1) {
                                    carouselRef.current?.scrollTo({ x: CARD_SNAP_INTERVAL, animated: false });
                                    nextIndex = 0;
                                }

                                if (nextIndex >= 0 && nextIndex < deckSize && nextIndex !== safeIndex) {
                                    setDeckIndex(nextIndex);
                                }
                            }}
                        >
                            {carouselProfiles.map((profile, trackIndex) => (
                                <View key={`${profile.id}-${trackIndex}`} style={styles.profileCarouselItem}>
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={`View ${profile.name}'s profile`}
                                        onPress={() => { void performAction(profile, 'VIEW'); }}
                                        style={styles.photoProfileCard}
                                    >
                                        <AuthenticatedProfilePhoto uri={profile.image} headers={imageHeaders} style={styles.photoProfileImage}>
                                            <LinearGradient
                                                colors={['rgba(15,8,5,0.02)', 'rgba(15,8,5,0.08)', 'rgba(15,8,5,0.88)']}
                                                locations={[0, 0.48, 1]}
                                                style={StyleSheet.absoluteFill}
                                                pointerEvents="none"
                                            />
                                        </AuthenticatedProfilePhoto>

                                        <View style={styles.photoProfileTopRow}>
                                            <View style={styles.photoCardMarkers}>
                                                {profile.online ? (
                                                    <View style={styles.photoOnlinePill}>
                                                        <View style={styles.onlineDotSmall} />
                                                        <Text variant="caption" color={CREAM}>Online</Text>
                                                    </View>
                                                ) : null}
                                                {profile.cardMarker === 'Ⓢ' ? (
                                                    <View accessibilityLabel="S" style={styles.syntheticCardMarker}>
                                                        <Text style={styles.syntheticCardMarkerText}>Ⓢ</Text>
                                                    </View>
                                                ) : null}
                                            </View>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={`More options for ${profile.name}`}
                                                onPress={() => openFeature(`Profile options: ${profile.name}`)}
                                                style={styles.photoProfileMore}
                                            >
                                                <Ionicons name="ellipsis-horizontal" size={21} color={CREAM} />
                                            </Pressable>
                                        </View>

                                        <View style={styles.profileActionRail}>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={`Like ${profile.name}`}
                                                onPress={(event) => { event.stopPropagation(); handleLike(profile); }}
                                                disabled={profileActionBusy}
                                                style={[styles.profileActionButton, likedProfiles.includes(profile.id) && styles.profileActionButtonActive]}
                                            >
                                                <Ionicons name={likedProfiles.includes(profile.id) ? 'heart' : 'heart-outline'} size={21} color={likedProfiles.includes(profile.id) ? '#F28B9A' : CREAM} />
                                            </Pressable>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={`Send Chocolate to ${profile.name}`}
                                                onPress={(event) => { event.stopPropagation(); handleChocolate(profile); }}
                                                disabled={profileActionBusy}
                                                style={[styles.profileActionButton, styles.chocolateActionButton, chocolateSentProfiles.includes(profile.id) && styles.profileActionButtonActive]}
                                            >
                                                <ChocolatePieceIcon size={24} />
                                            </Pressable>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={`${savedProfiles.includes(profile.id) ? 'Unsave' : 'Save'} ${profile.name}`}
                                                onPress={(event) => { event.stopPropagation(); void toggleSaved(profile); }}
                                                disabled={profileActionBusy}
                                                style={[styles.profileActionButton, savedProfiles.includes(profile.id) && styles.profileActionButtonActive]}
                                            >
                                                <Ionicons name={savedProfiles.includes(profile.id) ? 'bookmark' : 'bookmark-outline'} size={20} color={savedProfiles.includes(profile.id) ? GOLD : CREAM} />
                                            </Pressable>
                                            <Pressable
                                                accessibilityRole="button"
                                                accessibilityLabel={`Open ${profile.name}'s profile`}
                                                onPress={(event) => { event.stopPropagation(); void performAction(profile, 'VIEW'); }}
                                                style={styles.profileActionButton}
                                            >
                                                <Ionicons name="person-outline" size={20} color={CREAM} />
                                            </Pressable>
                                        </View>

                                        <View style={styles.photoProfileInfo}>
                                            <View style={styles.photoProfileNameRow}>
                                                <Text style={styles.photoProfileName} numberOfLines={1}>
                                                    {profile.name}, {profile.age}
                                                </Text>
                                                {profile.verified && <Ionicons name="checkmark-circle" size={19} color="#E8BE79" />}
                                            </View>
                                            <CompatibilitySummary result={profile} compact />
                                            <View style={styles.photoProfileMetaLine}>
                                                <Ionicons name="location-outline" size={14} color="#F8DCC6" />
                                                <Text style={styles.photoProfileMetaText} numberOfLines={1}>
                                                    {profile.location ? `${profile.location} · ${profile.distance}` : profile.distance}
                                                </Text>
                                            </View>
                                            <Text style={styles.photoProfileInterests} numberOfLines={2}>
                                                {profile.interests}
                                            </Text>
                                        </View>
                                    </Pressable>
                                </View>
                            ))}
                        </ScrollView>

                        <View style={styles.carouselHintRow}>
                            <Ionicons name="arrow-back" size={13} color={GOLD} />
                            <Text variant="caption" color={colors.moonlight.silver}>Swipe to explore more profiles</Text>
                            <Ionicons name="arrow-forward" size={13} color={GOLD} />
                        </View>
                    </View>
                ) : (
                    <View style={styles.emptyCard}>
                        <Ionicons name="sparkles-outline" size={30} color={GOLD} />
                        <Text variant="heading3" color={CREAM}>
                            {initialDiscoverySearch ? 'No eligible profiles found' : partnerSearchQuery.trim() ? 'No matching users found' : 'You’ve met everyone for now'}
                        </Text>
                        <Text variant="bodySmall" color={colors.moonlight.silver}>
                            {initialDiscoverySearch
                                ? `No eligible profiles were returned for this ${initialDiscoverySearch.source === 'nearby' ? 'Nearby' : 'Location Search'} search.`
                                : partnerSearchQuery.trim()
                                    ? 'Try a different name or phone number.'
                                : 'Bring the demo profiles back to explore them again.'}
                        </Text>
                        {!initialDiscoverySearch && (
                            <Pressable onPress={resetDeck} style={styles.resetButton}>
                                <Text variant="label" color={GOLD}>Reset demo profiles</Text>
                            </Pressable>
                        )}
                    </View>
                )}

                {/* Activity */}
                <View style={styles.statsRow}>
                    {[
                        { n: discoveryStats ? String(discoveryStats.likes) : '—', label: 'Chocolate', feature: 'Chocolate' },
                        { n: discoveryStats ? String(discoveryStats.matches) : '—', label: 'Matches', feature: 'Matches' },
                        { n: discoveryStats?.messages === null || !discoveryStats ? '—' : String(discoveryStats.messages), label: 'Messages', feature: 'Chats' },
                    ].map((stat) => (
                        <Pressable
                            key={stat.label}
                            style={styles.stat}
                            onPress={() => openFeature(stat.feature)}
                            accessibilityRole="button"
                            accessibilityLabel={`${stat.n} ${stat.label.toLowerCase()}, open ${stat.feature}`}
                        >
                            <LinearGradient
                                colors={['#2B1A12', '#21140E', ESPRESSO]}
                                start={{ x: 0, y: 0 }}
                                end={{ x: 1, y: 1 }}
                                style={StyleSheet.absoluteFill}
                                pointerEvents="none"
                            />
                            <Text style={styles.statNumber}>{stat.n}</Text>
                            <Text variant="bodySmall" color={colors.moonlight.silver}>{stat.label}</Text>
                        </Pressable>
                    ))}
                </View>

                {/* Just matched */}
                <View style={styles.section}>
                    <View style={styles.sectionHeading}>
                        <SectionTitle first="Mutual" rest="Matches" />
                        <View style={styles.matchSectionActions}>
                            <Pressable disabled={matchesLoading || matchesRefreshing} onPress={refreshMatches} hitSlop={8} style={styles.matchRefreshButton} accessibilityRole="button" accessibilityLabel="Refresh matches">
                                {matchesRefreshing ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="refresh-outline" size={15} color={GOLD} />}
                                <Text variant="caption" color={GOLD}>{matchesRefreshing ? 'Refreshing' : 'Refresh'}</Text>
                            </Pressable>
                            <Pressable onPress={() => openFeature('Matches')} hitSlop={8} style={styles.seeAll}>
                                <Text variant="label" color={GOLD}>See all</Text>
                                <Ionicons name="chevron-forward" size={15} color={GOLD} />
                            </Pressable>
                        </View>
                    </View>
                    {matchesLoading ? (
                        <View style={styles.matchesPreviewState}>
                            <ActivityIndicator size="small" color={GOLD} />
                            <Text variant="bodySmall" color={colors.moonlight.silver}>Loading your matches…</Text>
                        </View>
                    ) : matchesError && mutualMatches.length === 0 ? (
                        <View style={styles.matchesPreviewState}>
                            <Ionicons name="cloud-offline-outline" size={25} color={GOLD} />
                            <Text variant="bodySmall" color={colors.moonlight.silver}>Your matches couldn’t be loaded.</Text>
                            <Pressable disabled={matchesLoading || matchesRefreshing} onPress={refreshMatches} accessibilityRole="button">
                                <Text variant="label" color={GOLD}>TRY AGAIN</Text>
                            </Pressable>
                        </View>
                    ) : mutualMatches.length === 0 ? (
                        <View style={styles.matchesEmptyCard}>
                            <View style={styles.matchesEmptyIcon}><Ionicons name="heart-outline" size={25} color={GOLD} /></View>
                            <View style={styles.matchesEmptyCopy}>
                                <Text variant="label" color={CREAM}>Your next mutual connection starts here</Text>
                                <Text variant="caption" color={colors.moonlight.silver}>Like privately saves a profile. A Chocolate stays pending until they send one back; reciprocal Chocolate creates a Match.</Text>
                            </View>
                        </View>
                    ) : (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.matchesRow}>
                            {mutualMatches.map((profile) => (
                                <Pressable key={profile.matchId ?? profile.id} style={styles.matchItem} onPress={() => { void performAction(profile, 'VIEW'); }} accessibilityRole="button" accessibilityLabel={`Open ${profile.name}, age ${profile.age}`}>
                                    <View style={styles.matchRing}>
                                        <AuthenticatedProfilePhoto uri={profile.image} headers={imageHeaders} style={styles.matchPhoto} />
                                        {profile.online && <View style={styles.onlineDot} />}
                                    </View>
                                    <Text variant="label" color={CREAM} numberOfLines={1}>{profile.name}, {profile.age}</Text>
                                    {!!profile.location && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={1}>{profile.location}</Text>}
                                </Pressable>
                            ))}
                        </ScrollView>
                    )}
                    {!!matchesError && mutualMatches.length > 0 && (
                        <Pressable disabled={matchesRefreshing} onPress={refreshMatches} style={styles.matchInlineError} accessibilityRole="button">
                            <Text variant="caption" color={colors.moonlight.silver}>Couldn’t refresh your matches. Tap to try again.</Text>
                        </Pressable>
                    )}
                </View>

                {/* Find your partner */}
                <View style={styles.findPartnerSearch}>
                    <Ionicons name="search-outline" size={20} color={GOLD} />
                    <TextInput
                        value={partnerSearchQuery}
                        onChangeText={handlePartnerSearchChange}
                        placeholder="Search by name or phone number..."
                        placeholderTextColor={colors.moonlight.silver}
                        style={styles.findPartnerInput}
                        returnKeyType="search"
                        editable={!partnerSearchLoading}
                        accessibilityLabel="Find a registered user by name or phone number"
                    />
                    {partnerSearchLoading && (
                        <View style={styles.partnerSearchLoading} accessibilityLiveRegion="polite">
                            <ActivityIndicator size="small" color={GOLD} />
                            <Text variant="caption" color={colors.moonlight.silver}>Searching...</Text>
                        </View>
                    )}
                </View>
                {partnerSearchError && (
                    <View style={styles.partnerSearchError}>
                        <Text variant="caption" color={colors.moonlight.silver}>Search couldn’t be completed.</Text>
                        <Pressable
                            disabled={partnerSearchLoading}
                            onPress={() => { void refreshFeed(partnerSearchQuery.trim()).catch(() => undefined); }}
                            accessibilityRole="button"
                            accessibilityLabel="Retry partner search"
                        >
                            <Text variant="caption" color={GOLD}>Try again</Text>
                        </Pressable>
                    </View>
                )}

                {/* Places */}
                <View style={styles.section}>
                    <SectionTitle first="Meet" rest="Somewhere" />
                    <View style={styles.placeRow}>
                        <Pressable
                            style={styles.placeCard}
                            onPress={() => onOpenNearby?.()}
                            accessibilityRole="button"
                            accessibilityLabel="Nearby, explore this area"
                        >
                            <LinearGradient colors={['#2B1A12', '#21140E', ESPRESSO]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.placeGradient}>
                                <View style={styles.placeIcon}>
                                    <Ionicons name="navigate-outline" size={18} color={GOLD} />
                                </View>
                                <Text style={styles.placeTitle}>Nearby</Text>
                                <Text variant="bodySmall" color={colors.moonlight.silver} style={styles.placeSubtitle}>Explore this area</Text>
                            </LinearGradient>
                        </Pressable>

                        <Pressable
                            style={styles.placeCard}
                            onPress={() => onOpenLocationSearch?.()}
                            accessibilityRole="button"
                            accessibilityLabel="Location Search, explore anywhere"
                        >
                            <LinearGradient colors={['#FFE6D2', CHAMPAGNE, '#F2C9A8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.placeGradient}>
                                <View style={[styles.placeIcon, styles.placeIconLight]}>
                                    <Ionicons name="earth-outline" size={18} color={COCOA} />
                                </View>
                                <Text style={[styles.placeTitle, { color: COCOA }]}>Location Search</Text>
                                <Text variant="bodySmall" color="#704537" style={styles.placeSubtitle}>Explore anywhere</Text>
                            </LinearGradient>
                        </Pressable>
                    </View>

                    <View style={styles.chipRow}>
                        {([
                            { title: 'KISMAT', icon: 'sparkles-outline' },
                            { title: 'Saved Profiles', icon: 'bookmark-outline' },
                        ] as { title: string; icon: IconName }[]).map((chip) => (
                            <Pressable key={chip.title} onPress={() => openFeature(chip.title)} style={styles.chip}>
                                <LinearGradient
                                    colors={['#2B1A12', '#21140E', ESPRESSO]}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 1 }}
                                    style={StyleSheet.absoluteFill}
                                    pointerEvents="none"
                                />
                                <Ionicons name={chip.icon} size={13} color={GOLD} />
                                <Text variant="label" color={CREAM} style={styles.chipText}>{chip.title}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>

                {/* Privacy controls */}
                <View style={styles.membershipCard}>
                    <LinearGradient colors={['#FFE6D2', CHAMPAGNE, '#F2C9A8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                    <Pressable
                        onPress={() => onOpenPrivacyLock?.()}
                        style={styles.membershipHeader}
                        accessibilityRole="button"
                        accessibilityLabel="Open Privacy Controls"
                    >
                        <View style={[styles.membershipIcon, styles.placeIconLight]}>
                            <Ionicons name="shield-checkmark-outline" size={21} color={COCOA} />
                        </View>
                        <View style={styles.membershipCopy}>
                            <Text style={[styles.membershipTitle, { color: COCOA }]}>Privacy Controls</Text>
                            <Text variant="bodySmall" color="#704537">
                                Manage who can discover you and where you appear.
                            </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={20} color={COCOA} />
                    </Pressable>
                </View>

                {/* Premium */}
                <View style={styles.membershipCard}>
                    <LinearGradient colors={['#2B1A12', '#21140E', ESPRESSO]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
                    <Pressable
                        onPress={() => setPlansOpen((open) => !open)}
                        style={styles.membershipHeader}
                        accessibilityRole="button"
                        accessibilityLabel="Show or hide membership plans"
                    >
                        <View style={styles.membershipIcon}>
                            <Ionicons name="diamond-outline" size={21} color={GOLD} />
                        </View>
                        <View style={styles.membershipCopy}>
                            <Text style={styles.membershipTitle}>Find your perfect plan</Text>
                            <Text variant="bodySmall" color={colors.moonlight.silver}>
                                Choose how far you want to take your experience.
                            </Text>
                        </View>
                        <Ionicons name={plansOpen ? 'chevron-up' : 'chevron-down'} size={20} color={GOLD} />
                    </Pressable>

                    {plansOpen && (
                        <View style={styles.planList}>
                            {plans.map((plan) => {
                                const isPremium = 'premium' in plan && plan.premium;
                                return (
                                    <View key={plan.name} style={[styles.plan, isPremium && styles.planPremium]}>
                                        <View style={styles.planHeading}>
                                            <Text style={[styles.planName, isPremium && { color: GOLD }]}>{plan.name}</Text>
                                            <Text variant="label" color={GOLD}>{plan.tag}</Text>
                                        </View>
                                        <Text variant="bodySmall" color={colors.moonlight.silver}>{plan.description}</Text>
                                        {plan.features.map((feature) => {
                                            const off = 'unavailable' in feature && feature.unavailable;
                                            return (
                                                <View key={feature.text} style={styles.feature}>
                                                    <Ionicons
                                                        name={off ? 'close-circle-outline' : 'checkmark-circle'}
                                                        size={15}
                                                        color={off ? '#A39BAF' : GOLD}
                                                    />
                                                    <Text variant="bodySmall" color={off ? '#A39BAF' : CREAM} style={styles.featureText}>
                                                        {feature.text}
                                                    </Text>
                                                </View>
                                            );
                                        })}
                                    </View>
                                );
                            })}
                            <View style={styles.safetyNote}>
                                <Ionicons name="shield-checkmark-outline" size={16} color={GOLD} />
                                <Text variant="bodySmall" color={colors.moonlight.silver} style={styles.featureText}>
                                    Basic safety tools, including blocking and reporting, are available to everyone.
                                </Text>
                            </View>
                            <Text variant="caption" color={colors.moonlight.silver} style={styles.pricingNote}>
                                Membership prices and final plan limits will be announced later.
                            </Text>
                        </View>
                    )}

                    <Pressable
                        onPress={() => openFeature('Membership & Plans')}
                        style={styles.compareButton}
                        accessibilityRole="button"
                        accessibilityLabel="Compare all CHOCOLATE membership plans"
                    >
                        <LinearGradient
                            colors={['#FFE6D2', CHAMPAGNE, '#F2C9A8']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={StyleSheet.absoluteFill}
                            pointerEvents="none"
                        />
                        <Text variant="label" color={COCOA}>Compare all plans</Text>
                        <Ionicons name="arrow-forward" size={16} color={COCOA} />
                    </Pressable>
                </View>

                <View style={styles.footer}>
                </View>
            </ScrollView>

            {/* Bottom navigation */}
            <View style={styles.bottomNav}>
                {bottomItems.map((item) => {
                    const active = activeTab === item.label;
                    return (
                        <Pressable
                            key={item.label}
                            onPress={() => {
                                setActiveTab(item.label);
                                if (item.label !== 'Home') openFeature(item.label);
                            }}
                            style={styles.bottomItem}
                        >
                            <View style={styles.bottomIconWrap}>
                                <Ionicons name={item.icon as IconName} size={22} color={active ? COCOA : 'rgba(84,39,25,0.68)'} />
                            </View>
                        </Pressable>
                    );
                })}
            </View>

            {/* Navigation drawer */}
            <Modal
                visible={drawerVisible}
                transparent
                animationType="fade"
                statusBarTranslucent
                navigationBarTranslucent
                onRequestClose={() => setDrawerVisible(false)}
            >
                <View style={styles.drawerRoot}>
                    <Pressable style={styles.drawerBackdrop} onPress={() => setDrawerVisible(false)} />
                    <View style={styles.drawer}>
                        <LinearGradient colors={['#FFE6D2', CHAMPAGNE, '#F2C9A8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />

                        <View style={styles.drawerHeader}>
                            <View style={styles.drawerLogoWrap}>
                                <ChocolateLogo size={230} />
                            </View>
                        </View>


                        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.drawerItems}>
                            {[...drawerItems, ...(isVideoReviewer ? [{ label: 'Video Reviews', icon: 'eye-outline' }] : [])].map((item) => (
                                <Pressable
                                    key={item.label}
                                    onPress={() => {
                                        if (item.label === 'Video Verification') { setDrawerVisible(false); onOpenVideoVerification?.(); return; }
                                        if (item.label === 'Video Reviews') { setDrawerVisible(false); onOpenVideoReviews?.(); return; }
                                        openFeature(item.label);
                                    }}
                                    style={[
                                        styles.drawerItem,
                                        item.label === 'Home' && styles.drawerItemActive,
                                        item.label === 'Log Out' && styles.logoutItem,
                                    ]}
                                >
                                    <Ionicons
                                        name={item.icon as IconName}
                                        size={21}
                                        color={COCOA}
                                    />
                                    <Text variant="label" color={COCOA} style={styles.drawerItemText}>
                                        {item.label}
                                    </Text>
                                    {item.label === 'Video Verification' && videoReviewPending && <Text variant="caption" color="#8A5B23">Pending review</Text>}
                                    {item.label === 'Premium' && <Ionicons name="sparkles" size={16} color={GOLD} />}
                                </Pressable>
                            ))}
                        </ScrollView>

                        <Text variant="caption" color="#704537" style={styles.drawerFooter}>
                            Made for connections.
                        </Text>
                    </View>
                </View>
            </Modal>

            <Modal visible={notificationVisible} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={closeSocialDrawer}>
                <View style={styles.socialDrawerModalRoot}>
                    <Animated.View style={[styles.socialDrawerBackdrop, { opacity: socialDrawerBackdropOpacity }]} />
                    <Pressable style={styles.socialDrawerBackdropPressable} onPress={closeSocialDrawer} accessibilityRole="button" accessibilityLabel="Close notifications drawer" />
                    <Animated.View style={[styles.socialDrawerPanel, { width: notificationDrawerWidth, transform: [{ translateX: socialDrawerTranslateX }] }]}>
                    <SafeAreaView style={styles.socialDrawerSafeArea} edges={['top', 'bottom']}>
                    <View style={styles.socialDrawerContent}>
                        <View style={[styles.modalTitleRow, styles.socialDrawerTitleRow]} {...socialDrawerPanResponder.panHandlers}>
                            <Text variant="heading3" numberOfLines={1} style={[styles.modalHeading, styles.socialDrawerHeading]}>{socialPanel === 'chocolates' ? 'Incoming Chocolate' : socialPanel === 'matches' ? 'Matches' : socialPanel === 'savedProfiles' ? 'Saved Profiles' : 'Notifications'}</Text>
                            <Pressable onPress={closeSocialDrawer} accessibilityRole="button" accessibilityLabel="Close notifications drawer" hitSlop={8}>
                                <Ionicons name="close" size={24} color={colors.ivory} />
                            </Pressable>
                        </View>
                        <View style={styles.socialTabs}>{(['chocolates', 'matches', 'savedProfiles'] as const).map(panel => <Pressable key={panel} onPress={() => void showSocialPanel(panel)} style={[styles.socialTab, socialPanel === panel && styles.socialTabActive]}><Text variant="caption" color={socialPanel === panel ? ESPRESSO : CREAM}>{panel === 'chocolates' ? 'CHOCOLATE' : panel === 'matches' ? 'MATCHES' : 'SAVED PROFILES'}</Text></Pressable>)}</View>
                        {socialPanel === 'matches' ? (
                            <View style={styles.matchesPanel}>
                                <View style={styles.matchesPanelToolbar}>
                                    <Text variant="caption" color={colors.moonlight.silver}>{mutualMatches.length} {mutualMatches.length === 1 ? 'Match' : 'Matches'}</Text>
                                    <Pressable disabled={matchesLoading || matchesRefreshing} onPress={refreshMatches} style={styles.matchRefreshButton} accessibilityRole="button" accessibilityLabel="Refresh matches">
                                        {matchesRefreshing || (matchesLoading && mutualMatches.length > 0) ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="refresh-outline" size={16} color={GOLD} />}
                                        <Text variant="caption" color={GOLD}>{matchesRefreshing ? 'Refreshing' : 'Refresh'}</Text>
                                    </Pressable>
                                </View>
                                {matchesLoading ? (
                                    <View style={styles.matchesModalState}>
                                        <ActivityIndicator size="large" color={GOLD} />
                                        <Text variant="bodySmall" color={colors.moonlight.silver}>Loading your Matches…</Text>
                                    </View>
                                ) : matchesError && mutualMatches.length === 0 ? (
                                    <View style={styles.matchesModalState}>
                                        <Ionicons name="cloud-offline-outline" size={34} color={GOLD} />
                                        <Text variant="label" color={CREAM}>Your Matches haven’t loaded</Text>
                                        <Text variant="caption" color={colors.moonlight.silver}>Check your connection and try again.</Text>
                                        <Pressable disabled={matchesLoading || matchesRefreshing} onPress={refreshMatches} style={styles.matchesRetryButton} accessibilityRole="button">
                                            <Text variant="label" color={ESPRESSO}>TRY AGAIN</Text>
                                        </Pressable>
                                    </View>
                                ) : mutualMatches.length === 0 ? (
                                    <View style={styles.matchesModalState}>
                                        <View style={styles.matchesEmptyIconLarge}><Ionicons name="heart-outline" size={31} color={GOLD} /></View>
                                        <Text variant="heading3" color={CREAM}>Mutual Chocolate makes a Match</Text>
                                        <Text variant="bodySmall" color={colors.moonlight.silver} style={styles.matchesEmptyMessage}>When you and someone send Chocolate to each other, their profile will appear here. Your Matches will be ready whenever you are.</Text>
                                    </View>
                                ) : (
                                    <ScrollView style={styles.matchesDetailList} showsVerticalScrollIndicator={false}>
                                        {!!matchesError && (
                                            <Pressable disabled={matchesRefreshing} onPress={refreshMatches} style={styles.matchErrorBanner} accessibilityRole="button">
                                                <Ionicons name="cloud-offline-outline" size={16} color={GOLD} />
                                                <Text variant="caption" color={colors.moonlight.silver}>Couldn’t refresh. Tap to try again.</Text>
                                            </Pressable>
                                        )}
                                        {mutualMatches.map(match => (
                                            <View key={match.matchId ?? match.id} style={styles.matchDetailCard}>
                                                <Pressable style={styles.matchDetailIdentity} onPress={() => { closeSocialDrawer(); void performAction(match, 'VIEW'); }} accessibilityRole="button" accessibilityLabel={`Open ${match.name}, age ${match.age}`}>
                                                    <View style={styles.matchDetailPhotoWrap}>
                                                        <AuthenticatedProfilePhoto uri={match.image} headers={imageHeaders} style={styles.matchDetailPhoto} />
                                                        {match.online && <View style={styles.matchDetailOnlineDot} />}
                                                    </View>
                                                    <View style={styles.matchDetailCopy}>
                                                        <Text variant="heading3" color={CREAM} numberOfLines={1}>{match.name}, {match.age}</Text>
                                                        {!!match.profession && <Text variant="caption" color={GOLD} numberOfLines={1}>{match.profession}</Text>}
                                                        {!!match.location && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={1}>{match.location}</Text>}
                                                        {!!match.interests && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={2}>{match.interests}</Text>}
                                                        {!!match.about && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={2}>{match.about}</Text>}
                                                    </View>
                                                    <Ionicons name="chevron-forward" size={18} color={GOLD} />
                                                </Pressable>
                                                <Pressable disabled={!match.matchId || unmatchingMatchIds.includes(match.matchId)} onPress={() => confirmUnmatch(match)} style={styles.matchUnmatchButton} accessibilityRole="button" accessibilityLabel={`Unmatch ${match.name}`}>
                                                    {match.matchId && unmatchingMatchIds.includes(match.matchId) ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="person-remove-outline" size={16} color={GOLD} />}
                                                    <Text variant="caption" color={GOLD}>Unmatch</Text>
                                                </Pressable>
                                            </View>
                                        ))}
                                    </ScrollView>
                                )}
                            </View>
                        ) : socialBusy ? (
                            <View style={styles.emptyNotification}><ActivityIndicator size="small" color={GOLD} /><Text variant="bodySmall" color={colors.moonlight.silver}>Loading…</Text></View>
                        ) : socialError ? (
                            <View style={styles.emptyNotification}><Text variant="bodySmall" color={colors.moonlight.silver}>{socialError}</Text><Pressable onPress={() => void showSocialPanel(socialPanel)}><Text variant="label" color={GOLD}>TRY AGAIN</Text></Pressable></View>
                        ) : socialPanel === 'savedProfiles' ? (
                            <View style={styles.savedSocialPanel}>
                                <View style={styles.matchesPanelToolbar}>
                                    <Text variant="caption" color={colors.moonlight.silver}>Only you can see profiles you save.</Text>
                                    <Pressable disabled={socialBusy} onPress={() => void showSocialPanel('savedProfiles')} style={styles.matchRefreshButton} accessibilityRole="button" accessibilityLabel="Refresh Saved Profiles">
                                        {socialBusy ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="refresh-outline" size={16} color={GOLD} />}
                                        <Text variant="caption" color={GOLD}>Refresh</Text>
                                    </Pressable>
                                </View>
                                {savedSocialLoadError ? <Text accessibilityRole="alert" variant="caption" color={GOLD} style={styles.savedSocialError}>{savedSocialLoadError}</Text> : null}
                                {savedSocialProfiles.length ? (
                                    <ScrollView
                                        ref={savedSocialScrollRef}
                                        style={styles.socialList}
                                        showsVerticalScrollIndicator={false}
                                        onScrollEndDrag={event => onSavedProfilesScrollPositionChange?.(event.nativeEvent.contentOffset.y)}
                                        onMomentumScrollEnd={event => onSavedProfilesScrollPositionChange?.(event.nativeEvent.contentOffset.y)}
                                    >
                                        {savedSocialProfiles.map(profile => (
                                            <View key={profile.id} style={styles.savedSocialProfileRow}>
                                                <Pressable
                                                    accessibilityRole="button"
                                                    accessibilityLabel={`Open ${profile.name}, age ${profile.age}`}
                                                    onPress={() => { closeSocialDrawer(); onOpenSavedProfile?.(profile.id, profile.cardMarker === 'Ⓢ'); }}
                                                    style={styles.savedSocialProfileOpen}
                                                >
                                                    <View style={styles.savedSocialPhotoFrame}>
                                                        <AuthenticatedProfilePhoto uri={getDiscoveryPhotoUrl(profile.image)} headers={imageHeaders} style={styles.savedSocialAvatar} />
                                                    </View>
                                                    <View style={styles.savedSocialProfileInfo}>
                                                        <Text variant="label" color={CREAM} numberOfLines={1} style={styles.savedSocialProfileName}>{profile.name}, {profile.age}</Text>
                                                        {!!profile.location && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={1} style={styles.savedSocialProfileDetail}>{profile.location}</Text>}
                                                        {!!profile.interests && <Text variant="caption" color={colors.moonlight.silver} numberOfLines={1} style={styles.savedSocialProfileDetail}>{profile.interests}</Text>}
                                                    </View>
                                                    <View style={styles.savedSocialChevron}><Ionicons name="chevron-forward" size={18} color={GOLD} /></View>
                                                </Pressable>
                                                <Pressable
                                                    accessibilityRole="button"
                                                    accessibilityLabel={`Unsave ${profile.name}`}
                                                    accessibilityState={{ disabled: savedSocialRemovingId !== null }}
                                                    disabled={savedSocialRemovingId !== null}
                                                    onPress={() => void unsaveSocialProfile(profile)}
                                                    style={styles.savedSocialUnsaveButton}
                                                >
                                                    {savedSocialRemovingId === profile.id ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="bookmark-outline" size={18} color={GOLD} />}
                                                </Pressable>
                                            </View>
                                        ))}
                                        {savedSocialHasMore ? (
                                            <Pressable disabled={savedSocialLoadingMore} onPress={() => void loadMoreSavedSocialProfiles()} style={styles.savedSocialLoadMore} accessibilityRole="button">
                                                {savedSocialLoadingMore ? <ActivityIndicator size="small" color={GOLD} /> : <Ionicons name="chevron-down" size={17} color={GOLD} />}
                                                <Text variant="label" color={GOLD}>{savedSocialLoadingMore ? 'LOADING…' : 'LOAD MORE'}</Text>
                                            </Pressable>
                                        ) : null}
                                    </ScrollView>
                                ) : (
                                    <View style={styles.savedSocialEmpty}>
                                        <Ionicons name="bookmark-outline" size={34} color={GOLD} />
                                        <Text variant="heading3" color={CREAM}>Keep a profile close</Text>
                                        <Text variant="bodySmall" color={colors.moonlight.silver} style={styles.matchesEmptyMessage}>Profiles you save with Save Profile will appear here.</Text>
                                    </View>
                                )}
                            </View>
                        ) : socialPanel === 'chocolates' ? (
                            incomingChocolates.length ? (
                                <ScrollView style={styles.socialList}>
                                    {incomingChocolates.map(chocolate => (
                                        <View key={chocolate.id} style={styles.incomingChocolateCard}>
                                            <Pressable style={styles.socialRow} onPress={() => { closeSocialDrawer(); onOpenOtherProfile?.(chocolate.id); }}>
                                                <AuthenticatedProfilePhoto uri={getDiscoveryPhotoUrl(chocolate.image)} headers={imageHeaders} style={styles.socialAvatar} />
                                                <View style={styles.socialText}>
                                                    <Text variant="label" color={CREAM}>{chocolate.name}, {chocolate.age}</Text>
                                                    <Text variant="caption" color={colors.moonlight.silver}>Sent you Chocolate</Text>
                                                </View>
                                                <ChocolatePieceIcon size={25} />
                                            </Pressable>
                                            <Text variant="caption" color={colors.moonlight.silver} style={styles.chocolateInvitation}>Would you like to send Chocolate in return?</Text>
                                            <Pressable disabled={respondingToChocolateId !== null} style={styles.replyChocolateButton} onPress={() => void respondToChocolate(chocolate)} accessibilityRole="button" accessibilityLabel={`Send Chocolate in return to ${chocolate.name}`}>
                                                {respondingToChocolateId === chocolate.id ? <ActivityIndicator size="small" color={ESPRESSO} /> : <ChocolatePieceIcon size={20} />}
                                                <Text variant="label" color={ESPRESSO}>{respondingToChocolateId === chocolate.id ? 'SENDING…' : 'SEND CHOCOLATE IN RETURN'}</Text>
                                            </Pressable>
                                        </View>
                                    ))}
                                </ScrollView>
                            ) : <View style={styles.emptyNotification}><ChocolatePieceIcon size={36} /><Text variant="label" color={CREAM}>No incoming Chocolate yet</Text></View>
                        ) : notificationRows.length ? (
                            <ScrollView style={styles.socialList}>
                                {notificationRows.map(item => (
                                    <Pressable key={item.id} style={[styles.socialRow, !item.read && styles.socialRowUnread]} onPress={() => {
                                        void markDiscoveryNotificationRead(item.id).then(() => setNotificationRows(rows => rows.map(row => row.id === item.id ? { ...row, read: true } : row))).catch(() => undefined);
                                        if (item.matchId) {
                                            const match = mutualMatches.find(row => row.matchId === item.matchId);
                                            if (match) { closeSocialDrawer(); onOpenOtherProfile?.(match.id); }
                                        } else if (item.profileId) { closeSocialDrawer(); onOpenOtherProfile?.(item.profileId); }
                                    }}>
                                        {item.type === 'CHOCOLATE' ? <ChocolatePieceIcon size={24} /> : <Ionicons name={item.type === 'MATCH' ? 'heart' : 'heart-outline'} size={20} color={GOLD} />}
                                        <View style={styles.socialText}>
                                            <Text variant="label" color={CREAM}>{item.type === 'MATCH' ? (item.actorName ? `You and ${item.actorName} have a mutual Chocolate match` : 'You have a mutual Chocolate match') : item.type === 'CHOCOLATE' ? (item.actorName ? `You’ve received Chocolate from ${item.actorName}.` : 'You’ve received Chocolate.') : 'A previous profile reaction'}</Text>
                                            <Text variant="caption" color={colors.moonlight.silver}>{new Date(item.createdAt).toLocaleDateString()}</Text>
                                        </View>
                                        {!item.read && <View style={styles.socialUnreadDot} />}
                                    </Pressable>
                                ))}
                            </ScrollView>
                        ) : <View style={styles.emptyNotification}><Ionicons name="notifications-outline" size={32} color={GOLD} /><Text variant="label" color={CREAM}>You&apos;re all caught up</Text></View>}
                    </View>
                    </SafeAreaView>
                    </Animated.View>
                </View>
            </Modal>
        </SafeAreaView>
        </GestureHandlerRootView>
    );
}

function SectionTitle({ first, rest }: { first: string; rest: string }) {
    return (
        <Text style={styles.sectionTitle}>
            <Text style={styles.sectionTitleLight}>{first} </Text>
            <Text style={styles.sectionTitleGold}>{rest}</Text>
        </Text>
    );
}

const styles = StyleSheet.create({
    screen: { flex: 1, backgroundColor: '#160905' },

    // Header
    headerAmbientFade: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 170,
        zIndex: 0,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingTop: 6,
        paddingBottom: 12,
        borderBottomWidth: 0,
    },
    menuButton: {
        width: 40,
        height: 38,
        alignItems: 'flex-start',
        justifyContent: 'center',
    },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
    headerIcon: { width: 36, height: 38, alignItems: 'center', justifyContent: 'center' },
    notificationDot: {
        position: 'absolute',
        top: 7,
        right: 7,
        width: 8,
        height: 8,
        borderRadius: radii.pill,
        backgroundColor: COCOA,
    },

    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: 28, gap: spacing.lg },
    activeSearchBanner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingVertical: 11, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(213,181,140,0.25)', backgroundColor: 'rgba(43,26,18,0.92)' },
    activeSearchCopy: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 150 },
    activeSearchLabel: { fontSize: 11.5 },
    returnToFeedButton: { minHeight: 38, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(213,181,140,0.34)' },
    returnToFeedButtonPressed: { opacity: 0.76 },
    returnToFeedText: { fontSize: 10.5 },
    profilesLoadingState: { minHeight: 170, alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 18, backgroundColor: 'rgba(43,26,18,0.55)' },

    // Context pills
    contextPillsRow: { width: '100%', flexDirection: 'row', gap: DASHBOARD_DISCOVERY_CONTROL_GAP },
    discoveryRefreshButton: {
        width: DASHBOARD_DISCOVERY_ACTION_WIDTH,
        minHeight: 36,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.32)',
        backgroundColor: ESPRESSO,
    },
    discoveryRefreshError: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 13,
        paddingVertical: 9,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.22)',
        backgroundColor: 'rgba(43,26,18,0.78)',
    },
    discoveryRefreshErrorText: { flex: 1 },
    discoveryRefreshRetry: { paddingVertical: 5, paddingHorizontal: 8 },
    dashboardDiscoveryFiltersButton: {
        width: DASHBOARD_DISCOVERY_ACTION_WIDTH,
        minHeight: 36,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        backgroundColor: ESPRESSO,
    },
    contextPill: {
        flex: 1,
        minWidth: 0,
        minHeight: 42,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        backgroundColor: ESPRESSO,
        overflow: 'hidden',
    },
    contextText: { flex: 1, minWidth: 0, fontSize: 11.5 },
    intentDropdownAnchor: { flexShrink: 0, zIndex: 20 },
    discoveryDropdownAnchor: { flexShrink: 0, zIndex: 19 },
    discoveryFiltersDropdownAnchor: { flexShrink: 0, zIndex: 22 },
    discoveryFiltersDismiss: {
        position: 'absolute',
        top: -Dimensions.get('window').height,
        left: -Dimensions.get('window').width,
        right: -Dimensions.get('window').width,
        bottom: -Dimensions.get('window').height,
        zIndex: 1,
    },
    discoveryDropdownDismiss: {
        position: 'absolute',
        top: 0,
        left: -spacing.md,
        right: -Dimensions.get('window').width,
        bottom: -Dimensions.get('window').height,
        zIndex: 1,
    },
    discoveryDropdown: {
        position: 'absolute',
        top: 42,
        left: 0,
        maxHeight: Dimensions.get('window').height * 0.72,
        borderRadius: 15,
        backgroundColor: 'transparent',
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.22)',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 7 },
        shadowOpacity: 0.3,
        shadowRadius: 12,
        elevation: 12,
        zIndex: 2,
    },
    discoveryDropdownScroll: { maxHeight: Dimensions.get('window').height * 0.72 },
    discoveryDropdownContent: { padding: 6 },
    discoveryFiltersDropdown: { maxHeight: Dimensions.get('window').height * 0.72 },
    discoveryFiltersScroll: { maxHeight: Dimensions.get('window').height * 0.72 },
    discoveryFiltersContent: { padding: 8, gap: 6 },
    filterDropdownTitleRow: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    filterDropdownClose: { minWidth: 30, minHeight: 30, alignItems: 'center', justifyContent: 'center' },
    browsePreferencesSubmenu: {
        marginTop: 2,
        marginBottom: 6,
        paddingVertical: 8,
        gap: 9,
    },
    browsePreferenceSection: { gap: 6 },
    browsePreferenceHeading: { minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    gestureHandlerRoot: { flex: 1 },
    browsePreferenceHorizontalScroll: { width: '100%', flexGrow: 0, flexShrink: 0 },
    browsePreferenceHorizontalContent: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', alignSelf: 'flex-start' },
    browsePreferenceHorizontalOption: {
        minHeight: 32,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 4,
    },
    browsePreferenceOptionSeparator: { marginHorizontal: 1 },
    browsePreferenceOptionText: { flexShrink: 0 },
    discoveryDropdownOptionSelected: { backgroundColor: 'rgba(248,220,198,0.14)' },
    intentDropdownDismiss: {
        position: 'absolute',
        top: 0,
        left: -spacing.md,
        right: -Dimensions.get('window').width,
        bottom: -Dimensions.get('window').height,
        zIndex: 1,
    },
    intentDropdown: {
        position: 'absolute',
        top: 42,
        left: 0,
        right: 0,
        minWidth: 190,
        padding: 6,
        borderRadius: 15,
        backgroundColor: 'transparent',
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.22)',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 7 },
        shadowOpacity: 0.3,
        shadowRadius: 12,
        elevation: 12,
        zIndex: 2,
    },
    intentDropdownOption: {
        minHeight: 38,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingHorizontal: 9,
        borderRadius: 10,
    },
    intentDropdownOptionSelected: { backgroundColor: 'rgba(248,220,198,0.12)' },
    intentDropdownOptionText: { flex: 1, fontSize: 11.5 },

    // Original photo-led profile carousel
    profileCarousel: {
        // Extend to the screen edges so the neighbouring card preview has room,
        // while keeping the active card centred at its original width.
        marginHorizontal: -spacing.md,
    },
    profileCarouselContent: {
        // The ScrollView extends to the full screen width via negative margins.
        // Equal side padding centres the active card at every snap position.
        paddingLeft: (Dimensions.get('window').width - PROFILE_CARD_WIDTH) / 2,
        paddingRight: (Dimensions.get('window').width - PROFILE_CARD_WIDTH) / 2,
        gap: PROFILE_CARD_GAP,
    },
    profileCarouselItem: {
        width: PROFILE_CARD_WIDTH,
    },
    photoProfileCard: {
        width: '100%',
        height: 410,
        borderRadius: 24,
        overflow: 'hidden',
        backgroundColor: '#2A170F',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 9 },
        shadowOpacity: 0.34,
        shadowRadius: 16,
        elevation: 8,
    },
    photoProfileImage: {
        ...StyleSheet.absoluteFill,
        width: '100%',
        height: '100%',
        resizeMode: 'cover',
    },
    photoProfileTopRow: {
        position: 'absolute',
        top: 12,
        left: 12,
        right: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    photoCardMarkers: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    syntheticCardMarker: {
        width: 22,
        height: 22,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(22,13,8,0.52)',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.42)',
    },
    syntheticCardMarkerText: {
        color: 'rgba(255,240,223,0.82)',
        fontSize: 12,
        lineHeight: 16,
    },
    photoOnlinePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: radii.pill,
        backgroundColor: 'rgba(22,13,8,0.72)',
    },
    onlineDotSmall: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#4ADE80',
    },
    photoProfileMore: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(22,13,8,0.55)',
    },
    photoProfileInfo: {
        position: 'absolute',
        left: 17,
        right: 58,
        bottom: 18,
        gap: 7,
    },
    profileActionRail: {
        position: 'absolute',
        right: 10,
        top: '34%',
        alignItems: 'center',
        gap: 10,
    },
    profileActionButton: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(22,13,8,0.78)',
        borderWidth: 0,
        borderColor: 'transparent',
    },
    chocolateActionButton: {
        backgroundColor: 'rgba(74,39,24,0.94)',
        borderWidth: 1,
        borderColor: 'rgba(229,182,117,0.72)',
    },
    profileActionButtonActive: {
        backgroundColor: 'rgba(75,32,23,0.96)',
        borderWidth: 0,
        borderColor: 'transparent',
    },
    photoProfileNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    photoProfileName: {
        fontFamily: 'CormorantGaramond_600SemiBold',
        fontSize: 31,
        lineHeight: 36,
        color: '#FFF0DF',
        flexShrink: 1,
    },
    photoProfileMetaLine: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    photoProfileMetaText: {
        fontFamily: 'Montserrat_500Medium',
        fontSize: 11,
        lineHeight: 16,
        color: '#F8E8D8',
        flexShrink: 1,
    },
    photoProfileInterests: {
        fontFamily: 'Montserrat_500Medium',
        fontSize: 11,
        lineHeight: 16,
        color: '#F8DCC6',
    },
    carouselHintRow: {
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 8,
        paddingTop: 8,
    },
    upNextRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 12, paddingHorizontal: 4 },
    upNextChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 4,
        paddingLeft: 4,
        paddingRight: 12,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.3)',
        backgroundColor: 'rgba(43,26,18,0.9)',
    },
    upNextPhoto: { width: 30, height: 30, borderRadius: 15 },
    emptyCard: {
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.xl,
        backgroundColor: 'rgba(43,26,18,0.9)',
        borderRadius: 28,
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.25)',
    },
    resetButton: { paddingVertical: 8, paddingHorizontal: 14 },

    // Stats
    statsRow: { flexDirection: 'row', gap: 8 },
    stat: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: 6,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        backgroundColor: ESPRESSO,
        overflow: 'hidden',
    },
    statNumber: {
        fontFamily: 'CormorantGaramond_600SemiBold',
        fontSize: 23,
        lineHeight: 26,
        color: CREAM,
    },

    // Sections
    section: { gap: spacing.md },
    sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sectionTitle: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 26, lineHeight: 32 },
    sectionTitleLight: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 26, lineHeight: 32, color: '#F8F4F0' },
    sectionTitleGold: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 26, lineHeight: 32, color: GOLD },
    seeAll: { flexDirection: 'row', alignItems: 'center', gap: 3 },
    matchSectionActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    matchRefreshButton: { minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2 },
    matchesPreviewState: {
        minHeight: 112,
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing.sm,
        padding: spacing.md,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.16)',
        backgroundColor: 'rgba(35,19,13,0.58)',
    },
    matchesEmptyCard: {
        minHeight: 90,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.md,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        backgroundColor: 'rgba(35,19,13,0.62)',
    },
    matchesEmptyIcon: { width: 46, height: 46, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(248,220,198,0.09)', borderWidth: 1, borderColor: 'rgba(248,220,198,0.22)' },
    matchesEmptyCopy: { flex: 1, gap: 5 },
    matchInlineError: { alignSelf: 'center', paddingVertical: 4 },

    matchesRow: { gap: spacing.md, paddingRight: spacing.md },
    findPartnerSearch: {
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: spacing.md,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.24)',
        backgroundColor: 'rgba(35,19,13,0.78)',
        marginTop: spacing.sm,
    },
    findPartnerInput: {
        flex: 1,
        minWidth: 0,
        paddingVertical: 0,
        color: CREAM,
        fontSize: 14,
    },
    partnerSearchLoading: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    partnerSearchError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: spacing.xs },
    ageFilterRow: { flexDirection: 'row', gap: 10 },
    ageFilterField: { flex: 1, gap: spacing.xs },
    ageFilterInput: { height: 38, color: CREAM, fontSize: 13, borderRadius: radii.md, borderWidth: 1, borderColor: 'rgba(248,220,198,0.24)', paddingHorizontal: 10, backgroundColor: 'rgba(35,19,13,0.78)' },
    filterActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    filterClearButton: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 6 },
    filterApply: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill, backgroundColor: GOLD, justifyContent: 'center' },
    filterActionText: { fontSize: 10.5, lineHeight: 13 },
    matchItem: { width: 94, alignItems: 'center', gap: 5 },
    matchRing: {
        width: 74,
        height: 74,
        borderRadius: radii.pill,
        padding: 2.5,
        borderWidth: 1.5,
        borderColor: 'rgba(248,220,198,0.78)',
    },
    matchPhoto: { width: '100%', height: '100%', borderRadius: radii.pill },
    matchCardMarker: {
        position: 'absolute',
        top: 2,
        left: 2,
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(22,13,8,0.6)',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.4)',
    },
    matchCardMarkerText: { color: 'rgba(255,240,223,0.82)', fontSize: 10, lineHeight: 13 },
    onlineDot: {
        position: 'absolute',
        right: 0,
        bottom: 1,
        width: 14,
        height: 14,
        borderRadius: radii.pill,
        backgroundColor: '#4ADE80',
        borderWidth: 2,
        borderColor: ESPRESSO,
    },
    matchesPanel: { flex: 1, minHeight: 0, gap: spacing.xs },
    matchesPanelToolbar: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    matchesModalState: { minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingHorizontal: spacing.md },
    matchesEmptyIconLarge: { width: 68, height: 68, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(248,220,198,0.08)', borderWidth: 1, borderColor: 'rgba(248,220,198,0.24)' },
    matchesEmptyMessage: { textAlign: 'center', maxWidth: 270, lineHeight: 20 },
    matchesRetryButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.lg, borderRadius: radii.pill, backgroundColor: GOLD },
    matchesDetailList: { flex: 1, minHeight: 0, marginTop: spacing.xs },
    matchErrorBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderRadius: radii.md, backgroundColor: 'rgba(248,220,198,0.07)', marginBottom: spacing.sm },
    matchDetailCard: { marginBottom: spacing.sm, padding: spacing.sm, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(248,220,198,0.15)', backgroundColor: 'rgba(255,240,223,0.035)' },
    matchDetailIdentity: { minHeight: 86, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    matchDetailPhotoWrap: { position: 'relative' },
    matchDetailPhoto: { width: 68, height: 68, borderRadius: radii.pill, borderWidth: 1.5, borderColor: 'rgba(248,220,198,0.55)' },
    matchDetailOnlineDot: { position: 'absolute', right: 1, bottom: 1, width: 13, height: 13, borderRadius: radii.pill, backgroundColor: '#4ADE80', borderWidth: 2, borderColor: '#1D110B' },
    matchDetailCopy: { flex: 1, minWidth: 0, gap: 3 },
    matchUnmatchButton: { alignSelf: 'flex-end', minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.sm, borderRadius: radii.pill, borderWidth: 1, borderColor: 'rgba(248,220,198,0.24)', marginTop: spacing.xs },

    // Places
    placeRow: { flexDirection: 'row', gap: 12 },
    placeCard: {
        flex: 1,
        borderRadius: 22,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.28)',
    },
    placeGradient: { minHeight: 92, padding: 9, gap: 2, justifyContent: 'flex-end' },
    placeIcon: {
        width: 29,
        height: 29,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 2,
        backgroundColor: 'rgba(213,181,140,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.28)',
    },
    placeIconLight: { backgroundColor: 'rgba(84,39,25,0.08)', borderColor: 'rgba(84,39,25,0.25)' },
    placeTitle: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 17, lineHeight: 19, color: CREAM },
    placeSubtitle: { fontSize: 11, lineHeight: 14 },
    chipRow: { flexDirection: 'row', gap: 10, width: '100%' },
    chip: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        minHeight: 40,
        paddingHorizontal: 8,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.18)',
        overflow: 'hidden',
    },
    chipText: { fontSize: 11.5 },

    // Membership
    membershipCard: {
        overflow: 'hidden',
        gap: 12,
        padding: spacing.md,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: 'rgba(248,220,198,0.22)',
    },
    membershipHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    membershipIcon: {
        width: 29,
        height: 29,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(213,181,140,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.28)',
    },
    membershipCopy: { flex: 1, gap: 2 },
    membershipTitle: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 22, lineHeight: 27, color: CREAM },
    planList: { gap: 10 },
    plan: {
        gap: 7,
        padding: 12,
        borderRadius: radii.md,
        backgroundColor: 'rgba(255,255,255,0.035)',
        borderWidth: 1,
        borderColor: 'rgba(199,203,217,0.14)',
    },
    planPremium: { backgroundColor: 'rgba(213,181,140,0.07)', borderColor: 'rgba(213,181,140,0.4)' },
    planHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    planName: { fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 20, lineHeight: 24, color: CREAM },
    feature: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    featureText: { flex: 1 },
    safetyNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 2 },
    pricingNote: { textAlign: 'center' },
    compareButton: {
        minHeight: 46,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        borderRadius: radii.pill,
        backgroundColor: CHAMPAGNE,
        overflow: 'hidden',
    },
    footer: { alignItems: 'center', paddingTop: spacing.sm },

    // Bottom nav
    bottomAmbientFade: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: 190,
        zIndex: 0,
    },
    bottomNav: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        alignItems: 'center',
        paddingTop: 9,
        paddingBottom: 10,
        paddingHorizontal: 5,
        backgroundColor: 'transparent',
        borderTopWidth: 0,
    },
    bottomItem: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', gap: 3 },
    bottomIconWrap: { minWidth: 48, minHeight: 30, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },

    // Drawer
    drawerRoot: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
    drawerBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.65)' },
    drawer: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        height: '100%',
        width: '76%',
        maxWidth: 310,
        paddingTop: 24,
        paddingHorizontal: spacing.md,
        paddingBottom: spacing.md,
        borderRightWidth: 1,
        borderRightColor: 'rgba(84,39,25,0.25)',
        overflow: 'hidden',
    },
    drawerHeader: {
        height: 138,
        alignItems: 'center',
        justifyContent: 'center',
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(84,39,25,0.20)',
    },
    drawerLogoWrap: {
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
    },
    drawerItems: { paddingVertical: spacing.md, gap: 5 },
    drawerItem: { minHeight: 46, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, borderRadius: radii.md },
    drawerItemActive: { backgroundColor: 'rgba(84,39,25,0.12)' },
    drawerItemText: { flex: 1, marginLeft: 13 },
    logoutItem: {
        marginTop: spacing.sm,
        borderTopWidth: 1,
        borderTopColor: 'rgba(84,39,25,0.20)',
        paddingTop: spacing.sm,
    },
    drawerFooter: { textAlign: 'center', paddingTop: spacing.sm },

    socialDrawerModalRoot: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end', backgroundColor: 'transparent' },
    socialDrawerBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,1)' },
    socialDrawerBackdropPressable: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    socialDrawerPanel: {
        height: '100%',
        backgroundColor: '#1D110B',
        borderLeftWidth: 1,
        borderLeftColor: 'rgba(213,181,140,0.45)',
        elevation: 18,
    },
    socialDrawerSafeArea: { flex: 1, backgroundColor: '#1D110B' },
    socialDrawerContent: { flex: 1, minHeight: 0, paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.xs, gap: spacing.md },
    socialDrawerTitleRow: { minHeight: 42 },
    socialDrawerHeading: { flexShrink: 1, fontSize: 27, lineHeight: 32 },

    // Placeholder modals
    modalHeading: { fontFamily: 'CormorantGaramond_500Medium', fontSize: 32, lineHeight: 38, color: colors.ivory },
    modalTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
    placeholderSearch: {
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: spacing.md,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: 'rgba(199,203,217,0.23)',
        backgroundColor: 'rgba(16,11,22,0.72)',
    },
    emptyNotification: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.lg },
    socialTabs: { flexDirection: 'row', gap: 8, marginTop: spacing.sm },
    socialTab: { borderRadius: radii.pill, paddingHorizontal: 11, paddingVertical: 7, borderWidth: 1, borderColor: 'rgba(248,220,198,0.35)' },
    socialTabActive: { backgroundColor: GOLD, borderColor: GOLD },
    savedSocialPanel: { flex: 1, minHeight: 0 },
    socialList: { flex: 1, minHeight: 0, marginTop: spacing.sm },
    savedSocialProfileRow: { minHeight: 82, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: 'rgba(248,220,198,0.12)' },
    savedSocialProfileOpen: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
    savedSocialPhotoFrame: { width: 48, height: 48, flexShrink: 0, borderRadius: radii.pill, overflow: 'hidden' },
    savedSocialAvatar: { width: 48, height: 48, borderRadius: radii.pill },
    savedSocialProfileInfo: { flex: 1, minWidth: 0, gap: 3 },
    savedSocialProfileName: { minWidth: 0, flexShrink: 1 },
    savedSocialProfileDetail: { minWidth: 0, flexShrink: 1 },
    savedSocialChevron: { width: 22, height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
    savedSocialUnsaveButton: { width: 42, minHeight: 72, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
    savedSocialEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
    savedSocialLoadMore: { minHeight: 44, marginVertical: spacing.sm, borderWidth: 1, borderColor: 'rgba(248,220,198,0.35)', borderRadius: radii.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
    savedSocialError: { paddingTop: spacing.xs },
    incomingChocolateCard: { marginBottom: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderRadius: radii.md, borderWidth: 1, borderColor: 'rgba(248,220,198,0.18)', backgroundColor: 'rgba(255,240,223,0.035)' },
    socialRow: { minHeight: 68, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(248,220,198,0.12)' },
    socialRowUnread: { backgroundColor: 'rgba(248,220,198,0.06)' },
    socialAvatar: { width: 48, height: 48, borderRadius: radii.pill },
    socialText: { flex: 1, gap: 3 },
    chocolateInvitation: { paddingTop: spacing.xs, paddingBottom: spacing.sm },
    replyChocolateButton: { minHeight: 42, paddingHorizontal: spacing.sm, borderRadius: radii.pill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, backgroundColor: GOLD },
    socialIdentity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
    socialUnreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: GOLD },

    drawerLogo: {
    flex: 1,
    alignItems: 'flex-start',
    justifyContent: 'center',
},
});
