import React, { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { getAuthenticatedProfilePhotoUri, invalidateAuthenticatedProfilePhoto } from '../profile-photo-cache';

type Props = {
  uri: string;
  headers: Record<string, string>;
  style: StyleProp<ImageStyle>;
  children?: ReactNode;
};

export function AuthenticatedProfilePhoto({ uri, headers, style, children }: Props) {
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const authorization = headers.Authorization ?? headers.authorization;

  useEffect(() => {
    let active = true;
    setState('loading'); setLocalUri(null);
    void getAuthenticatedProfilePhotoUri(uri, headers).then((cachedUri) => {
      if (active) setLocalUri(cachedUri);
    }).catch(() => {
      if (active) setState('error');
    });
    return () => { active = false; };
  }, [uri, authorization, retryCount]);

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {localUri && state !== 'error' ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Image
            key={localUri}
            source={{ uri: localUri }}
            style={style}
            resizeMode="cover"
            onLoad={() => setState('loaded')}
            onError={() => {
              setLocalUri(null);
              void invalidateAuthenticatedProfilePhoto(uri, headers).catch(() => undefined).finally(() => setState('error'));
            }}
            accessibilityLabel="Profile photo"
          />
        </View>
      ) : null}
      {children}
      {state === 'loading' ? (
        <View style={styles.status}>
          <ActivityIndicator size="small" color="#F8DCC6" />
          <Text variant="caption" color="#FFF0DF">Loading photo…</Text>
        </View>
      ) : state === 'error' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry loading profile photo"
          onPress={(event) => { event.stopPropagation(); setRetryCount((value) => value + 1); }}
          style={styles.status}
        >
          <Ionicons name="image-outline" size={30} color="#F8DCC6" />
          <Text variant="caption" color="#FFF0DF">Photo unavailable</Text>
          <Text variant="caption" color="#F8DCC6">Tap to retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  status: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(22,13,8,0.34)',
  },
});
