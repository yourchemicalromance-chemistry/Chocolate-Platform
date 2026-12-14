import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { AuthenticatedProfilePhoto } from '../../components/AuthenticatedProfilePhoto';
import { ChocolatePieceIcon } from '../components/ChocolatePieceIcon';
import { CompatibilitySummary } from '../components/CompatibilityPresentation';
import { Text } from '../../components/Text';
import {
  getDiscoveryFeed,
  getDiscoveryPhotoUrl,
  getVideoAccessHeaders,
  recordProfileAction,
  saveDiscoveryModes,
  type DiscoveryMode,
  type DiscoveryFeedFilters,
  type DiscoveryProfile,
} from '../../auth-api';
import { runSingleFlight, requestKismatProfile } from '../../kismat-flow';
import { ChocolateLogo } from '../components/ChocolateLogo/ChocolateLogo';

type Props = {
  onBack: () => void;
  previousMode: DiscoveryMode;
  filters?: DiscoveryFeedFilters;
};

type KismatState = 'landing' | 'loading' | 'profile' | 'empty' | 'error';

const STARS = [
  { left: '12%', top: '13%', size: 2 }, { left: '83%', top: '17%', size: 3 },
  { left: '19%', top: '31%', size: 2 }, { left: '89%', top: '37%', size: 2 },
  { left: '8%', top: '57%', size: 3 }, { left: '92%', top: '67%', size: 2 },
  { left: '27%', top: '82%', size: 2 }, { left: '75%', top: '88%', size: 3 },
  { left: '51%', top: '10%', size: 2 }, { left: '67%', top: '47%', size: 2 },
];

export function ChocolateKismatScreen({ onBack, previousMode, filters = {} }: Props) {
  const { width } = useWindowDimensions();
  const [state, setState] = useState<KismatState>('landing');
  const [profile, setProfile] = useState<DiscoveryProfile | null>(null);
  const [photoHeaders, setPhotoHeaders] = useState<Record<string, string>>({});
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const revealLock = useRef(false);
  const actionLock = useRef(false);
  const [glow] = useState(() => new Animated.Value(0));
  const photoWidth = Math.min(width - 48, 390);

  useEffect(() => {
    if (state !== 'loading') {
      glow.stopAnimation();
      glow.setValue(0);
      return;
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(glow, { toValue: 1, duration: 1100, useNativeDriver: true }),
      Animated.timing(glow, { toValue: 0, duration: 1100, useNativeDriver: true }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [glow, state]);

  useEffect(() => {
    let active = true;
    if (!profile) return () => { active = false; };
    void getVideoAccessHeaders().then(headers => { if (active) setPhotoHeaders(headers); }).catch(() => undefined);
    return () => { active = false; };
  }, [profile]);

  const reveal = () => {
    if (revealLock.current) return;
    setState('loading');
    setActionError('');
    void runSingleFlight(revealLock, async () => {
      try {
        const selected = await requestKismatProfile(previousMode, {
          saveMode: saveDiscoveryModes,
          getFeed: getDiscoveryFeed,
        }, filters);
        if (!selected) {
          setProfile(null);
          setState('empty');
          return;
        }
        setProfile(selected);
        setState('profile');
      } catch {
        setProfile(null);
        setState('error');
      }
    }).catch(() => {
      setProfile(null);
      setState('error');
    });
  };

  const reactToProfile = async (action: 'LIKE' | 'CHOCOLATE') => {
    if (!profile || actionLock.current) return;
    actionLock.current = true;
    setActionBusy(true);
    setActionError('');
    try {
      const result = await recordProfileAction(profile.id, action, filters.genderIdentities, filters.genderFilterApplied);
      if (action === 'CHOCOLATE') {
        Alert.alert(result.mutualMatch ? 'Mutual Chocolate' : 'Chocolate sent', result.mutualMatch
          ? `You and ${profile.name} sent Chocolate to each other. You have a match.`
          : `Your Chocolate to ${profile.name} is pending until they respond.`);
      }
      setProfile(null);
      setState('landing');
    } catch {
      setActionError('That action could not be saved. Please try again.');
    } finally {
      actionLock.current = false;
      setActionBusy(false);
    }
  };

  const returnToLanding = () => {
    setProfile(null);
    setActionError('');
    setState('landing');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" backgroundColor="#100910" />
      <LinearGradient colors={['#100910', '#21101D', '#160D08']} locations={[0, 0.52, 1]} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {STARS.map((star, index) => (
          <View key={index} style={[styles.star, { left: star.left as `${number}%`, top: star.top as `${number}%`, width: star.size, height: star.size }]} />
        ))}
        <LinearGradient colors={['transparent', 'rgba(232,186,126,0.045)', 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      </View>

      <View style={styles.topBar}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Dashboard" hitSlop={12} style={styles.backButton}>
          <Ionicons name="arrow-back" size={21} color="#F4E8DC" />
        </Pressable>
        <Text style={styles.brand}>CHOCOLATE</Text>
        <View style={styles.topSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {state === 'profile' && profile ? (
          <View style={styles.profileContent}>
            <Text style={styles.eyebrow}>A MOMENT OF KISMAT</Text>
            <Text style={styles.profileTitle}>A connection, revealed.</Text>
            <View style={[styles.profilePhotoFrame, { width: photoWidth, height: Math.min(photoWidth * 1.03, 410) }]}>
              <LinearGradient colors={['#EBC58E', '#9E6549', '#56304F']} style={styles.photoBorder}>
                <View style={styles.photoInner}>
                  {profile.image ? (
                    <AuthenticatedProfilePhoto uri={getDiscoveryPhotoUrl(profile.image)} headers={photoHeaders} style={styles.profilePhoto}>
                      <LinearGradient colors={['transparent', 'rgba(15,8,16,0.88)']} locations={[0.42, 1]} style={StyleSheet.absoluteFill} />
                    </AuthenticatedProfilePhoto>
                  ) : (
                    <View style={[styles.photoPlaceholder, { width: photoWidth - 6, height: Math.min(photoWidth * 1.03, 410) - 6 }]}>
                      <Ionicons name="person-outline" size={58} color="#EBC58E" />
                    </View>
                  )}
                  <View style={styles.profileIdentity}>
                    <Text style={styles.profileName}>{profile.name}{profile.age ? `, ${profile.age}` : ''}</Text>
                    {!!profile.location && <Text style={styles.profileDetail}><Ionicons name="location-outline" size={13} color="#EBC58E" /> {profile.location}</Text>}
                    {!!profile.profession && <Text style={styles.profileDetail}>{profile.profession}</Text>}
                    <CompatibilitySummary result={profile} compact />
                  </View>
                </View>
              </LinearGradient>
            </View>
            {!!profile.about && <Text style={styles.profileAbout}>{profile.about}</Text>}
            {!!profile.interests && <Text style={styles.profileInterests}>{profile.interests}</Text>}
            {!!actionError && <Text accessibilityRole="alert" style={styles.actionError}>{actionError}</Text>}
            <View style={styles.actionsRow}>
              <ReactionButton label="LIKE" icon="heart" primary disabled={actionBusy} onPress={() => { void reactToProfile('LIKE'); }} />
              <ReactionButton label="CHOCOLATE" icon="chocolate" disabled={actionBusy} onPress={() => { void reactToProfile('CHOCOLATE'); }} />
            </View>
            {actionBusy && <ActivityIndicator color="#EBC58E" style={styles.actionSpinner} />}
          </View>
        ) : (
          <View style={styles.landingContent}>
            <View style={styles.logoWrap}><ChocolateLogo size={74} /></View>
            <Text style={styles.kismatTitle}>KISMAT</Text>
            <Text style={styles.tagline}>One unexpected discovery.{ '\n' }One possible connection.</Text>

            <View style={styles.heartStage}>
              <Animated.View
                style={[
                  styles.outerGlow,
                  {
                    opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.38, 0.88] }),
                    transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.08] }) }],
                  },
                ]}
              />
              <View style={styles.orbitOne} />
              <View style={styles.orbitTwo} />
              <View style={styles.heartCore}>
                <LinearGradient colors={['#5A304D', '#26121F', '#170E19']} style={StyleSheet.absoluteFill} />
                <Animated.View
                  style={[
                    styles.heartAura,
                    {
                      opacity: glow.interpolate({ inputRange: [0, 1], outputRange: [0.24, 0.75] }),
                      transform: [{ scale: glow.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1.18] }) }],
                    },
                  ]}
                />
                <Ionicons name="heart" size={56} color="#F2C99B" style={styles.heartIcon} />
                <View style={styles.heartSparkle}><Ionicons name="sparkles" size={18} color="#FFF0DF" /></View>
              </View>
              <View style={styles.constellationDotOne} />
              <View style={styles.constellationDotTwo} />
              <View style={styles.constellationDotThree} />
            </View>

            <Text style={styles.explainer}>Someone unexpected might be waiting for you.</Text>
            {state === 'loading' ? (
              <View style={styles.loadingNotice} accessibilityRole="progressbar">
                <ActivityIndicator color="#F2C99B" size="small" />
                <Text style={styles.loadingText}>A little magic is finding its way to you…</Text>
              </View>
            ) : state === 'empty' ? (
              <View style={styles.messageBox}>
                <Text style={styles.messageText}>Your next connection hasn’t appeared yet. Give KISMAT another try later.</Text>
                <ActionButton label="RETURN TO KISMAT" onPress={returnToLanding} secondary />
              </View>
            ) : state === 'error' ? (
              <View style={styles.messageBox}>
                <Text style={styles.messageText}>We couldn’t reveal a connection right now. Please try again.</Text>
                <ActionButton label="TRY AGAIN" onPress={reveal} secondary />
              </View>
            ) : (
              <ActionButton label="REVEAL MY KISMAT" onPress={reveal} />
            )}
            {state === 'loading' && <Text style={styles.privacyNote}>Your discovery follows your CHOCOLATE privacy settings.</Text>}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ActionButton({ label, onPress, secondary = false }: { label: string; onPress: () => void; secondary?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.primaryButton, secondary && styles.secondaryButton, pressed && styles.buttonPressed]}>
      {!secondary && <LinearGradient colors={['#F4D4A8', '#D9A96F', '#B77A52']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
      <Text style={[styles.primaryButtonText, secondary && styles.secondaryButtonText]}>{label}</Text>
      {!secondary && <Ionicons name="arrow-forward" size={17} color="#28151C" />}
    </Pressable>
  );
}

function ReactionButton({ label, icon, onPress, disabled, primary = false }: { label: string; icon: 'close' | 'heart' | 'chocolate'; onPress: () => void; disabled: boolean; primary?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={[styles.reactionButton, primary && styles.reactionButtonPrimary, disabled && styles.disabledButton]}>
      {icon === 'chocolate' ? <ChocolatePieceIcon size={23} /> : <Ionicons name={icon} size={19} color={primary ? '#27131B' : '#EBC58E'} />}
      <Text style={[styles.reactionLabel, primary && styles.reactionLabelPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#100910' },
  star: { position: 'absolute', borderRadius: 4, backgroundColor: '#F2C99B', opacity: 0.68 },
  topBar: { height: 48, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backButton: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: 'rgba(242,201,155,0.32)', alignItems: 'center', justifyContent: 'center' },
  brand: { color: '#E9D4C0', fontFamily: 'Montserrat_600SemiBold', fontSize: 10, letterSpacing: 4 },
  topSpacer: { width: 38 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 28 },
  landingContent: { alignItems: 'center', paddingTop: 0, paddingBottom: 22 },
  logoWrap: { height: 82, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  kismatTitle: { marginTop: 1, color: '#F3D6B3', fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 45, lineHeight: 51, letterSpacing: 5 },
  tagline: { marginTop: 2, color: '#E8D9CD', fontFamily: 'CormorantGaramond_500Medium', fontSize: 20, lineHeight: 25, textAlign: 'center' },
  heartStage: { width: 270, height: 270, marginTop: 9, alignItems: 'center', justifyContent: 'center' },
  outerGlow: { position: 'absolute', width: 203, height: 203, borderRadius: 102, backgroundColor: 'rgba(209,151,98,0.11)', shadowColor: '#F2C99B', shadowOpacity: 0.72, shadowRadius: 35, elevation: 12 },
  orbitOne: { position: 'absolute', width: 228, height: 228, borderRadius: 114, borderWidth: 1, borderColor: 'rgba(242,201,155,0.16)', transform: [{ rotate: '-24deg' }] },
  orbitTwo: { position: 'absolute', width: 194, height: 244, borderRadius: 122, borderWidth: 1, borderColor: 'rgba(202,145,137,0.14)', transform: [{ rotate: '38deg' }] },
  heartCore: { width: 150, height: 150, borderRadius: 75, borderColor: 'rgba(246,208,164,0.65)', borderWidth: 1.2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', shadowColor: '#F2C99B', shadowOpacity: 0.45, shadowRadius: 24, elevation: 14 },
  heartAura: { position: 'absolute', width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(235,177,131,0.32)' },
  heartIcon: { textShadowColor: 'rgba(255,222,174,0.8)', textShadowRadius: 22, textShadowOffset: { width: 0, height: 0 } },
  heartSparkle: { position: 'absolute', top: 32, right: 34 },
  constellationDotOne: { position: 'absolute', width: 7, height: 7, borderRadius: 4, left: 35, top: 71, backgroundColor: '#F2C99B', shadowColor: '#F2C99B', shadowRadius: 9, shadowOpacity: 0.8 },
  constellationDotTwo: { position: 'absolute', width: 5, height: 5, borderRadius: 3, right: 30, top: 111, backgroundColor: '#E5B89F' },
  constellationDotThree: { position: 'absolute', width: 4, height: 4, borderRadius: 2, right: 69, bottom: 24, backgroundColor: '#F2C99B' },
  explainer: { maxWidth: 300, marginTop: 0, color: '#EADCCE', fontFamily: 'Montserrat_400Regular', fontSize: 13, lineHeight: 21, textAlign: 'center' },
  primaryButton: { minHeight: 54, width: '100%', maxWidth: 350, paddingHorizontal: 22, marginTop: 23, borderRadius: 28, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, shadowColor: '#D8A76E', shadowOpacity: 0.28, shadowRadius: 14, elevation: 7 },
  primaryButtonText: { color: '#28151C', fontFamily: 'Montserrat_700Bold', fontSize: 12, letterSpacing: 1.15 },
  secondaryButton: { borderWidth: 1, borderColor: 'rgba(235,197,150,0.62)', backgroundColor: 'rgba(255,255,255,0.025)', shadowOpacity: 0, elevation: 0 },
  secondaryButtonText: { color: '#F0D2AE' },
  buttonPressed: { opacity: 0.84, transform: [{ scale: 0.99 }] },
  loadingNotice: { minHeight: 58, width: '100%', maxWidth: 330, marginTop: 22, paddingHorizontal: 16, borderRadius: 18, borderWidth: 1, borderColor: 'rgba(235,197,150,0.28)', backgroundColor: 'rgba(255,255,255,0.035)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 11 },
  loadingText: { color: '#EADCCE', fontFamily: 'Montserrat_500Medium', fontSize: 11, textAlign: 'center' },
  privacyNote: { marginTop: 14, color: 'rgba(234,220,206,0.58)', fontFamily: 'Montserrat_400Regular', fontSize: 9, textAlign: 'center' },
  messageBox: { width: '100%', maxWidth: 350, alignItems: 'center' },
  messageText: { marginTop: 18, color: '#EADCCE', fontFamily: 'CormorantGaramond_500Medium', fontSize: 21, lineHeight: 27, textAlign: 'center' },
  profileContent: { alignItems: 'center', paddingTop: 26, paddingBottom: 20 },
  eyebrow: { color: '#E7C194', fontFamily: 'Montserrat_600SemiBold', fontSize: 9, letterSpacing: 2.4 },
  profileTitle: { color: '#F6EDE3', fontFamily: 'CormorantGaramond_500Medium', fontSize: 29, marginTop: 5, marginBottom: 17, textAlign: 'center' },
  profilePhotoFrame: { padding: 2, borderRadius: 24, overflow: 'hidden' },
  photoBorder: { flex: 1, borderRadius: 22, padding: 2 },
  photoInner: { flex: 1, borderRadius: 20, overflow: 'hidden', backgroundColor: '#21101D' },
  profilePhoto: { width: '100%', height: '100%' },
  photoPlaceholder: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#261722' },
  profileIdentity: { position: 'absolute', left: 20, right: 20, bottom: 18 },
  profileName: { color: '#FFF5EA', fontFamily: 'CormorantGaramond_600SemiBold', fontSize: 34, lineHeight: 39, textShadowColor: '#120A10', textShadowRadius: 9 },
  profileDetail: { color: '#F3E3D2', fontFamily: 'Montserrat_400Regular', fontSize: 11, marginTop: 5 },
  profileAbout: { width: '100%', maxWidth: 390, color: '#F2E5D9', fontFamily: 'CormorantGaramond_500Medium', fontSize: 21, lineHeight: 27, textAlign: 'center', marginTop: 17 },
  profileInterests: { color: '#D8B995', fontFamily: 'Montserrat_500Medium', fontSize: 11, lineHeight: 18, textAlign: 'center', marginTop: 9 },
  actionsRow: { width: '100%', maxWidth: 390, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 23, gap: 9 },
  reactionButton: { flex: 1, minHeight: 55, borderWidth: 1, borderColor: 'rgba(235,197,150,0.48)', borderRadius: 17, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: 'rgba(255,255,255,0.025)' },
  reactionButtonPrimary: { backgroundColor: '#E9BD8B', borderColor: '#F1D4B0' },
  reactionLabel: { color: '#EBD2B5', fontFamily: 'Montserrat_600SemiBold', fontSize: 8, letterSpacing: 0.8 },
  reactionLabelPrimary: { color: '#27131B' },
  disabledButton: { opacity: 0.5 },
  actionSpinner: { marginTop: 12 },
  actionError: { color: '#F2B9B9', fontFamily: 'Montserrat_400Regular', fontSize: 11, textAlign: 'center', marginTop: 13 },
});
