import React from 'react';
import {
    ActivityIndicator,
    Alert,
    Platform,
    Pressable,
    ScrollView,
    StatusBar,
    StyleSheet,
    TextInput,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Contacts from 'expo-contacts';
import * as Location from 'expo-location';


import { spacing } from '../../theme';
import { Text } from '../../components/Text/Text';

export type PrivacyLockSettings = {
    contactLockEnabled: boolean;
    neighbourhoodLockEnabled: boolean;
    areaExclusionEnabled: boolean;
    undiscoverableEnabled: boolean;
    areaExclusionZones: {
        id?: string;
        areaLabel: string | null;
        latitude: number | null;
        longitude: number | null;
        radiusKm: number;
    }[];
};

type SelectedLocality = { areaLabel: string; latitude: number; longitude: number };

type PrivacyLockScreenProps = {
    onBack: () => void;
    settings: PrivacyLockSettings;
    onSettingsChange: (nextSettings: PrivacyLockSettings) => void;
    onSaveSettings?: (settings: PrivacyLockSettings, extra?: { contacts?: string[] }) => Promise<PrivacyLockSettings>;
    loading?: boolean;
    loadError?: string;
    onRetryLoad?: () => void;
};

type PrivacyToggleProps = {
    title: string;
    detail: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    value: boolean;
    onToggle: () => void;
    disabled?: boolean;
};

function PrivacyToggle({ title, detail, icon, value, onToggle, disabled = false }: PrivacyToggleProps) {
    return (
        <View style={styles.settingRow}>
            <View style={styles.settingIcon}>
                <Ionicons name={icon} size={19} color="#D5B58C" />
            </View>
            <View style={styles.settingCopy}>
                <Text style={styles.settingTitle}>{title}</Text>
                <Text style={styles.settingDescription}>{detail}</Text>
            </View>
            <Pressable
                accessibilityRole="switch"
                accessibilityLabel={title}
                accessibilityState={{ checked: value }}
                disabled={disabled}
                onPress={onToggle}
                style={[styles.toggle, value && styles.toggleOn]}
            >
                <View style={[styles.toggleKnob, value && styles.toggleKnobOn]} />
            </Pressable>
        </View>
    );
}

export function PrivacyLockScreen({
    onBack,
    settings,
    onSettingsChange,
    onSaveSettings,
    loading = false,
    loadError = '',
    onRetryLoad,
}: PrivacyLockScreenProps) {
    const [saving, setSaving] = React.useState(false);
    const [draft, setDraft] = React.useState(settings);
    const [previousSettings, setPreviousSettings] = React.useState(settings);
    const [feedback, setFeedback] = React.useState<{ message: string; kind: 'success' | 'error' | 'notice' } | null>(null);
    const [localityQuery, setLocalityQuery] = React.useState('');
    const [localityResults, setLocalityResults] = React.useState<SelectedLocality[]>([]);
    const [selectedLocality, setSelectedLocality] = React.useState<SelectedLocality | null>(null);
    const [zoneRadiusKm, setZoneRadiusKm] = React.useState(5);
    const [editingZoneIndex, setEditingZoneIndex] = React.useState<number | null>(null);
    const [searchingLocalities, setSearchingLocalities] = React.useState(false);
    const [localitySearchMessage, setLocalitySearchMessage] = React.useState('');
    if (settings !== previousSettings) {
        setPreviousSettings(settings);
        setDraft(settings);
    }
    const updateSetting = <K extends keyof PrivacyLockSettings>(
        key: K,
        value: PrivacyLockSettings[K],
    ) => {
        setDraft(current => ({ ...current, [key]: value }));
        setFeedback(null);
    };

    const searchLocalities = async () => {
        const query = localityQuery.trim();
        if (!query || searchingLocalities) return;
        setSearchingLocalities(true);
        setLocalitySearchMessage('');
        setLocalityResults([]);
        setSelectedLocality(null);
        try {
            if (Platform.OS === 'android') {
                let permission = await Location.getForegroundPermissionsAsync();
                if (!permission.granted) permission = await Location.requestForegroundPermissionsAsync();
                if (!permission.granted) throw new Error('Location permission is required by Android to search localities. Your current coordinates are not read for this search.');
            }
            const coordinates = await Location.geocodeAsync(query);
            if (!coordinates.length) throw new Error('No locality was found. Try a more specific place name.');
            const resolved = await Promise.all(coordinates.slice(0, 5).map(async point => {
                const [address] = await Location.reverseGeocodeAsync(point).catch(() => []);
                const labelParts = [address?.city, address?.district, address?.subregion, address?.region, address?.country]
                    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0);
                const label = [...new Set(labelParts)].join(', ') || query;
                return { areaLabel: label, latitude: point.latitude, longitude: point.longitude };
            }));
            const unique = resolved.filter((candidate, index) => resolved.findIndex(item => item.latitude === candidate.latitude && item.longitude === candidate.longitude) === index);
            setLocalityResults(unique);
            setLocalitySearchMessage(unique.length ? 'Select the locality to use for this zone.' : 'No locality was found. Try a more specific place name.');
        } catch (error) {
            setLocalitySearchMessage(error instanceof Error ? error.message : 'Unable to search localities. Please try again.');
        } finally {
            setSearchingLocalities(false);
        }
    };

    const startEditingZone = (index: number) => {
        const zone = draft.areaExclusionZones[index];
        setEditingZoneIndex(index);
        setLocalityQuery(zone.areaLabel ?? '');
        setZoneRadiusKm(zone.radiusKm);
        setLocalityResults([]);
        setSelectedLocality(zone.latitude !== null && zone.longitude !== null && zone.areaLabel
            ? { areaLabel: zone.areaLabel, latitude: zone.latitude, longitude: zone.longitude }
            : null);
        setLocalitySearchMessage(zone.latitude === null || zone.longitude === null ? 'Search and select a locality to restore this zone.' : 'Selected locality and coordinates loaded from your saved zone.');
        setFeedback(null);
    };

    const cancelZoneEdit = () => {
        setEditingZoneIndex(null);
        setLocalityQuery('');
        setLocalityResults([]);
        setSelectedLocality(null);
        setZoneRadiusKm(5);
        setLocalitySearchMessage('');
    };

    const saveZoneDraft = () => {
        if (!selectedLocality) {
            setFeedback({ message: 'Search for and select a locality before adding the zone.', kind: 'error' });
            return;
        }
        const zone = {
            ...(editingZoneIndex !== null && draft.areaExclusionZones[editingZoneIndex]?.id
                ? { id: draft.areaExclusionZones[editingZoneIndex].id }
                : {}),
            areaLabel: selectedLocality.areaLabel,
            latitude: selectedLocality.latitude,
            longitude: selectedLocality.longitude,
            radiusKm: Math.max(1, Math.min(25, zoneRadiusKm)),
        };
        setDraft(current => ({
            ...current,
            areaExclusionEnabled: true,
            areaExclusionZones: editingZoneIndex === null
                ? [...current.areaExclusionZones, zone]
                : current.areaExclusionZones.map((existing, index) => index === editingZoneIndex ? zone : existing),
        }));
        setFeedback(null);
        cancelZoneEdit();
    };

    const removeZoneDraft = (index: number) => {
        setDraft(current => {
            const areaExclusionZones = current.areaExclusionZones.filter((_zone, zoneIndex) => zoneIndex !== index);
            return { ...current, areaExclusionZones, ...(areaExclusionZones.length === 0 ? { areaExclusionEnabled: false } : {}) };
        });
        if (editingZoneIndex === index) cancelZoneEdit();
        else if (editingZoneIndex !== null && editingZoneIndex > index) setEditingZoneIndex(editingZoneIndex - 1);
        setFeedback(null);
    };

    const askContactConsent = () => new Promise<boolean>(resolve => {
        Alert.alert(
            'Use contacts for Contact Lock?',
            'CHOCOLATE will read phone and email entries from your contacts and send them to the service for matching. The service stores keyed hashes; contact entries are not shown to other users. Continue only if you agree.',
            [
                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                { text: 'Continue', onPress: () => resolve(true) },
            ],
            { cancelable: false, onDismiss: () => resolve(false) },
        );
    });

    const handleSave = async () => {
        if (!onSaveSettings || saving || loading || loadError) return;
        setSaving(true);
        setFeedback(null);
        try {
            const extra: { contacts?: string[] } = {};
            if (draft.contactLockEnabled && !settings.contactLockEnabled) {
                if (!await askContactConsent()) {
                    setDraft(settings);
                    setFeedback({ message: 'Contact Lock was not enabled. No contacts were read or sent.', kind: 'notice' });
                    return;
                }
                const permission = await Contacts.requestPermissionsAsync();
                if (permission.status !== 'granted') throw new Error('Contact permission was not granted. Contact Lock remains off. You can allow access in device settings and try again.');
                const values: string[] = [];
                let pageOffset = 0;
                let hasNextPage = true;
                while (hasNextPage) {
                    const page = await Contacts.getContactsAsync({ fields: [Contacts.Fields.Emails, Contacts.Fields.PhoneNumbers], pageSize: 500, pageOffset });
                    values.push(...page.data.flatMap(contact => [
                        ...(contact.emails ?? []).map(item => item.email),
                        ...(contact.phoneNumbers ?? []).map(item => item.number && `phone[IN]:${item.number}`),
                    ]).filter((value): value is string => Boolean(value)));
                    pageOffset += page.data.length;
                    hasNextPage = page.hasNextPage;
                    if (page.data.length === 0) break;
                }
                extra.contacts = [...new Set(values)];
                if (extra.contacts.length === 0) throw new Error('No phone numbers or email addresses were found in your contacts. Contact Lock remains off.');
            }
            if (draft.areaExclusionEnabled && draft.areaExclusionZones.length === 0) {
                throw new Error('Add at least one Area Exclusion zone before enabling this setting.');
            }
            if (draft.areaExclusionEnabled && draft.areaExclusionZones.some(zone => !zone.areaLabel?.trim() || zone.latitude === null || zone.longitude === null || !Number.isInteger(zone.radiusKm) || zone.radiusKm < 1 || zone.radiusKm > 25)) {
                throw new Error('Every active Area Exclusion zone needs a selected locality and a radius from 1 to 25 km. Edit or remove incomplete zones.');
            }
            const savedSettings = await onSaveSettings(draft, extra);
            setDraft(savedSettings);
            onSettingsChange(savedSettings);
            setFeedback({ message: 'Privacy choices saved.', kind: 'success' });
        } catch (error) {
            setDraft(settings);
            setFeedback({ message: error instanceof Error ? error.message : 'Unable to save privacy choices. Please try again.', kind: 'error' });
        } finally { setSaving(false); }
    };

    return (
        <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
            <LinearGradient
                colors={['#2B1A12', '#21140E', '#160905']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.gradient}
            >
                <StatusBar barStyle="light-content" backgroundColor="#160905" />
                <View style={styles.container}>
                <View style={styles.header}>
                    <View style={styles.headerCopy}>
                        <Text style={styles.eyebrow}>YOUR SPACE · YOUR RULES</Text>
                        <View style={styles.titleRow}>
                            <Text style={styles.heading}>Privacy </Text>
                            <Text style={styles.headingAccent}>Lock</Text>
                        </View>
                        <Text style={styles.subtitle}>
                            Choose where and how people can discover you.
                        </Text>
                    </View>
                </View>

                <ScrollView
                    style={styles.scroll}
                    contentContainerStyle={styles.scrollContent}
                    showsVerticalScrollIndicator={false}
                >
                    <View style={styles.groupCard}>
                        <View style={styles.groupHeading}>
                            <View style={styles.groupIcon}>
                                <Ionicons name="people-outline" size={14} color="#D5B58C" />
                            </View>
                            <Text style={styles.groupTitle}>Personal Privacy</Text>
                            <Ionicons name="chevron-down" size={14} color="rgba(213,181,140,0.72)" />
                        </View>

                        <PrivacyToggle
                            title="Contact Lock"
                            detail="Hide your profile from people in your phone contacts."
                            icon="people-outline"
                            value={draft.contactLockEnabled}
                            disabled={loading || saving || Boolean(loadError)}
                            onToggle={() => updateSetting('contactLockEnabled', !draft.contactLockEnabled)}
                        />
                        <View style={styles.settingDivider} />
                        <PrivacyToggle
                            title="Area Exclusion"
                            detail="Choose places where you do not want to appear."
                            icon="map-outline"
                            value={draft.areaExclusionEnabled}
                            disabled={loading || saving || Boolean(loadError)}
                            onToggle={() => updateSetting('areaExclusionEnabled', !draft.areaExclusionEnabled)}
                        />

                        {(draft.areaExclusionEnabled || draft.areaExclusionZones.length > 0) && (
                            <View style={styles.areaInputWrap}>
                                <Text style={styles.settingTitle}>Area Exclusion Zones</Text>
                                {draft.areaExclusionZones.map((zone, index) => (
                                    <View key={zone.id ?? `${zone.areaLabel ?? 'zone'}-${index}`} style={styles.zoneCard}>
                                        <View style={styles.zoneCopy}>
                                            <Text style={styles.zoneLabel}>{zone.areaLabel || 'Location needs selection'}</Text>
                                            <Text style={styles.zoneRadius}>{zone.radiusKm} km radius</Text>
                                        </View>
                                        <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${zone.areaLabel ?? 'exclusion'} zone`} disabled={loading || saving || Boolean(loadError)} onPress={() => startEditingZone(index)} style={styles.zoneAction}>
                                            <Text style={styles.zoneActionText}>Edit</Text>
                                        </Pressable>
                                        <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${zone.areaLabel ?? 'exclusion'} zone`} disabled={loading || saving || Boolean(loadError)} onPress={() => removeZoneDraft(index)} style={styles.zoneAction}>
                                            <Text style={styles.zoneRemoveText}>Remove</Text>
                                        </Pressable>
                                    </View>
                                ))}
                                <Text style={styles.settingTitle}>{editingZoneIndex === null ? 'Add an exclusion zone' : 'Edit exclusion zone'}</Text>
                                <TextInput
                                    editable={!loading && !saving && !loadError}
                                    value={localityQuery}
                                    onChangeText={(value) => {
                                        setLocalityQuery(value);
                                        setSelectedLocality(null);
                                        setLocalityResults([]);
                                        setLocalitySearchMessage('');
                                    }}
                                    placeholder="Search for a locality"
                                    placeholderTextColor="#B99E88"
                                    style={styles.areaInput}
                                />
                                <View style={styles.areaSearchRow}>
                                    <Pressable accessibilityRole="button" disabled={loading || saving || searchingLocalities || Boolean(loadError)} onPress={() => { void searchLocalities(); }} style={styles.areaSearchButton}>
                                        {searchingLocalities ? <ActivityIndicator size="small" color="#FFF0DF" /> : <Ionicons name="search" size={15} color="#FFF0DF" />}
                                        <Text style={styles.areaSearchText}>{searchingLocalities ? 'Searching…' : 'Search locality'}</Text>
                                    </Pressable>
                                    <Text style={styles.areaLimitNote}>1–25 km per zone</Text>
                                </View>
                                {!!localitySearchMessage && <Text accessibilityLiveRegion="polite" style={styles.localitySearchMessage}>{localitySearchMessage}</Text>}
                                {selectedLocality && <Text style={styles.selectedLocality}>Selected: {selectedLocality.areaLabel}</Text>}
                                {localityResults.map((result, index) => (
                                    <Pressable key={`${result.latitude}:${result.longitude}`} accessibilityRole="button" onPress={() => { setSelectedLocality(result); setLocalityQuery(result.areaLabel); setLocalityResults([]); setLocalitySearchMessage('Locality selected. Choose a radius and add the zone.'); }} style={styles.localityResult}>
                                        <Ionicons name="location-outline" size={16} color="#D5B58C" />
                                        <Text style={styles.localityResultText}>{result.areaLabel || `Locality result ${index + 1}`}</Text>
                                    </Pressable>
                                ))}
                                <Text style={styles.settingTitle}>Radius · {zoneRadiusKm} km</Text>
                                <View style={styles.radiusControl}>
                                    <Pressable accessibilityRole="button" accessibilityLabel="Decrease radius" disabled={zoneRadiusKm <= 1 || loading || saving} onPress={() => setZoneRadiusKm(value => Math.max(1, value - 1))} style={styles.radiusStepButton}>
                                        <Ionicons name="remove" size={17} color="#FFF0DF" />
                                    </Pressable>
                                    <Text style={styles.radiusValue}>{zoneRadiusKm} km</Text>
                                    <Pressable accessibilityRole="button" accessibilityLabel="Increase radius" disabled={zoneRadiusKm >= 25 || loading || saving} onPress={() => setZoneRadiusKm(value => Math.min(25, value + 1))} style={styles.radiusStepButton}>
                                        <Ionicons name="add" size={17} color="#FFF0DF" />
                                    </Pressable>
                                </View>
                                <View style={styles.zoneEditorActions}>
                                    <Pressable accessibilityRole="button" disabled={!selectedLocality || loading || saving || Boolean(loadError)} onPress={saveZoneDraft} style={[styles.addZoneButton, (!selectedLocality || loading || saving || Boolean(loadError)) && styles.saveButtonDisabled]}>
                                        <Text style={styles.addZoneText}>{editingZoneIndex === null ? 'Add zone' : 'Update zone'}</Text>
                                    </Pressable>
                                    {editingZoneIndex !== null && <Pressable accessibilityRole="button" disabled={loading || saving} onPress={cancelZoneEdit} style={styles.cancelZoneButton}><Text style={styles.cancelZoneText}>Cancel edit</Text></Pressable>}
                                </View>
                                <Text style={styles.areaLimitNote}>On Android, device location permission is required for locality geocoding. This screen does not read your current coordinates.</Text>
                            </View>
                        )}
                    </View>

                    <View style={styles.groupCard}>
                        <View style={styles.groupHeading}>
                            <View style={styles.groupIcon}>
                                <Ionicons name="compass-outline" size={14} color="#D5B58C" />
                            </View>
                            <Text style={styles.groupTitle}>Discovery Visibility</Text>
                            <Ionicons name="chevron-down" size={14} color="rgba(213,181,140,0.72)" />
                        </View>

                        <PrivacyToggle
                            title="Neighbourhood Lock"
                            detail="Use the existing 3 km neighbourhood boundary around your saved discovery location."
                            icon="home-outline"
                            value={draft.neighbourhoodLockEnabled}
                            disabled={loading || saving || Boolean(loadError)}
                            onToggle={() => updateSetting('neighbourhoodLockEnabled', !draft.neighbourhoodLockEnabled)}
                        />
                        <View style={styles.settingDivider} />
                        <PrivacyToggle
                            title="Undiscoverable Mode"
                            detail="Pause showing your profile in discovery."
                            icon="eye-off-outline"
                            value={draft.undiscoverableEnabled}
                            disabled={loading || saving || Boolean(loadError)}
                            onToggle={() => updateSetting('undiscoverableEnabled', !draft.undiscoverableEnabled)}
                        />
                    </View>

                    <Pressable disabled={saving || loading || Boolean(loadError)} onPress={() => { void handleSave(); }} style={[styles.saveButton, (saving || loading || Boolean(loadError)) && styles.saveButtonDisabled]}>
                        <Text style={styles.saveButtonText}>{loading ? 'Loading privacy choices…' : saving ? 'Saving…' : 'Save privacy choices'}</Text>
                        <Ionicons name="arrow-forward" size={16} color="#FFF0DF" />
                    </Pressable>
                    {loading && <ActivityIndicator color="#D5B58C" style={styles.feedbackSpinner} />}
                    {!!loadError && (
                        <View style={styles.feedbackRow}>
                            <Text style={[styles.feedbackText, styles.feedbackError]}>Saved privacy choices could not be loaded. {loadError}</Text>
                            <Pressable accessibilityRole="button" onPress={onRetryLoad} style={styles.retryButton}>
                                <Text style={styles.retryButtonText}>Retry</Text>
                            </Pressable>
                        </View>
                    )}
                    {!!feedback && <Text accessibilityLiveRegion="polite" style={[styles.feedbackText, feedback.kind === 'error' ? styles.feedbackError : feedback.kind === 'success' ? styles.feedbackSuccess : styles.feedbackNotice]}>{feedback.message}</Text>}
                    <Text style={styles.footer}>
                        Changes take effect after saving. Contact Lock, Neighbourhood Lock and Undiscoverable Mode are enforced in discovery. Area Exclusion supports one fixed 5 km zone; neighbourhood checks use your saved discovery location and fail closed if location data is missing.
                    </Text>
                </ScrollView>
                </View>
            </LinearGradient>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    safeArea: {
        flex: 1,
        backgroundColor: '#2B1A12',
    },
    gradient: {
        flex: 1,
    },
    container: {
        flex: 1,
        paddingHorizontal: spacing.lg,
        paddingTop: spacing.md,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 13,
        paddingBottom: spacing.lg,
    },
    backButton: {
        width: 42,
        height: 42,
        borderRadius: 15,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#2B1A12',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.22)',
        marginTop: 3,
    },
    headerCopy: {
        flex: 1,
        paddingTop: 1,
    },
    eyebrow: {
        fontFamily: 'System',
        fontSize: 9,
        fontWeight: '700',
        letterSpacing: 1.7,
        color: '#D5B58C',
        marginBottom: 1,
    },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
    },
    heading: {
        fontFamily: 'CormorantGaramond_600SemiBold',
        fontSize: 38,
        lineHeight: 42,
        color: '#FFF0DF',
    },
    headingAccent: {
        fontFamily: 'CormorantGaramond_600SemiBold',
        fontSize: 38,
        lineHeight: 42,
        color: '#D5B58C',
    },
    subtitle: {
        fontSize: 13,
        lineHeight: 19,
        color: '#CDB9A7',
        marginTop: 1,
    },
    scroll: {
        flex: 1,
    },
    scrollContent: {
        gap: 14,
        paddingBottom: 30,
    },
    groupCard: {
        borderRadius: 20,
        paddingHorizontal: 13,
        paddingTop: 13,
        paddingBottom: 9,
        backgroundColor: '#2B1A12',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.18)',
    },
    groupHeading: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingBottom: 9,
    },
    groupIcon: {
        width: 20,
        height: 20,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(213,181,140,0.12)',
    },
    groupTitle: {
        flex: 1,
        fontFamily: 'System',
        fontSize: 13,
        fontWeight: '600',
        color: '#D5B58C',
        letterSpacing: 0.1,
    },
    settingRow: {
        minHeight: 68,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 9,
    },
    settingIcon: {
        width: 34,
        height: 34,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(213,181,140,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.18)',
    },
    settingCopy: {
        flex: 1,
        gap: 3,
    },
    settingTitle: {
        fontFamily: 'System',
        fontSize: 13,
        lineHeight: 17,
        fontWeight: '600',
        color: '#FFF0DF',
    },
    settingDescription: {
        fontFamily: 'System',
        fontSize: 11,
        lineHeight: 15,
        color: '#CDB9A7',
    },
    toggle: {
        width: 42,
        height: 24,
        borderRadius: 12,
        padding: 3,
        justifyContent: 'center',
        backgroundColor: 'rgba(213,181,140,0.24)',
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.24)',
    },
    toggleOn: {
        backgroundColor: '#4B2017',
        borderColor: '#D5B58C',
    },
    toggleKnob: {
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: '#F8F4F0',
        alignSelf: 'flex-start',
    },
    toggleKnobOn: {
        alignSelf: 'flex-end',
    },
    settingDivider: {
        height: 1,
        marginLeft: 44,
        backgroundColor: 'rgba(213,181,140,0.18)',
    },
    areaInputWrap: {
        marginLeft: 44,
        paddingTop: 6,
        paddingBottom: 8,
        gap: 7,
    },
    areaInput: {
        minHeight: 46,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.24)',
        backgroundColor: '#160905',
        paddingHorizontal: 13,
        color: '#FFF0DF',
        fontSize: 13,
    },
    areaLimitNote: {
        fontFamily: 'System',
        fontSize: 10,
        lineHeight: 15,
        color: '#B99E88',
    },
    zoneCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        minHeight: 54,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: 'rgba(213,181,140,0.2)',
        backgroundColor: 'rgba(22,9,5,0.52)',
    },
    zoneCopy: { flex: 1, gap: 2 },
    zoneLabel: { color: '#FFF0DF', fontFamily: 'System', fontSize: 11, fontWeight: '600' },
    zoneRadius: { color: '#D5B58C', fontFamily: 'System', fontSize: 10 },
    zoneAction: { paddingHorizontal: 5, paddingVertical: 7 },
    zoneActionText: { color: '#D5B58C', fontFamily: 'System', fontSize: 10, fontWeight: '700' },
    zoneRemoveText: { color: '#E8A79A', fontFamily: 'System', fontSize: 10, fontWeight: '700' },
    areaSearchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    areaSearchButton: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#4B2017' },
    areaSearchText: { color: '#FFF0DF', fontFamily: 'System', fontSize: 10, fontWeight: '700' },
    localitySearchMessage: { color: '#CDB9A7', fontFamily: 'System', fontSize: 10, lineHeight: 15 },
    selectedLocality: { color: '#9DD7A4', fontFamily: 'System', fontSize: 10, lineHeight: 15 },
    localityResult: { minHeight: 39, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 9, borderRadius: 10, backgroundColor: 'rgba(213,181,140,0.1)' },
    localityResultText: { flex: 1, color: '#FFF0DF', fontFamily: 'System', fontSize: 11 },
    radiusControl: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 12 },
    radiusStepButton: { width: 34, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderWidth: 1, borderColor: 'rgba(213,181,140,0.3)', backgroundColor: '#2B1A12' },
    radiusValue: { minWidth: 55, color: '#D5B58C', textAlign: 'center', fontFamily: 'System', fontSize: 12, fontWeight: '700' },
    zoneEditorActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    addZoneButton: { minHeight: 38, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#4B2017' },
    addZoneText: { color: '#FFF0DF', fontFamily: 'System', fontSize: 11, fontWeight: '700' },
    cancelZoneButton: { paddingHorizontal: 8, paddingVertical: 8 },
    cancelZoneText: { color: '#D5B58C', fontFamily: 'System', fontSize: 10, fontWeight: '700' },
    saveButton: {
        minHeight: 50,
        borderRadius: 16,
        paddingHorizontal: 17,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        backgroundColor: '#4B2017',
        marginTop: 2,
    },
    saveButtonDisabled: { opacity: 0.58 },
    saveButtonText: {
        fontFamily: 'System',
        fontSize: 13,
        fontWeight: '700',
        color: '#FFF0DF',
    },
    feedbackSpinner: { marginVertical: 2 },
    feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    feedbackText: { flex: 1, fontFamily: 'System', fontSize: 11, lineHeight: 16, textAlign: 'center' },
    feedbackError: { color: '#F2A79B' },
    feedbackSuccess: { color: '#9DD7A4' },
    feedbackNotice: { color: '#D5B58C' },
    retryButton: { paddingHorizontal: 10, paddingVertical: 7 },
    retryButtonText: { color: '#D5B58C', fontFamily: 'System', fontSize: 11, fontWeight: '700' },
    footer: {
        fontFamily: 'System',
        fontSize: 10,
        lineHeight: 15,
        color: '#B99E88',
        textAlign: 'center',
        paddingHorizontal: 12,
    },
});
