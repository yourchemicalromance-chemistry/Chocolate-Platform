import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

type SearchResultsReadyPanelProps = {
  onGoToDashboard: () => void;
};

export function SearchResultsReadyPanel({ onGoToDashboard }: SearchResultsReadyPanelProps) {
  return (
    <View style={styles.panel}>
      <View style={styles.headerRow}>
        <View style={styles.icon}>
          <Ionicons name="checkmark-circle-outline" size={23} color="#F8DCC6" />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>Your search results are ready!</Text>
          <Text style={styles.message}>Your search has been populated. Go back to Dashboard to explore the profiles.</Text>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onGoToDashboard}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonText}>Go to Dashboard</Text>
        <Ionicons name="arrow-forward" size={17} color="#160905" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: '100%',
    gap: 13,
    padding: 16,
    marginBottom: 22,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: 'rgba(213,181,140,0.36)',
    backgroundColor: 'rgba(43,26,18,0.94)',
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: 'rgba(213,181,140,0.12)' },
  copy: { flex: 1, minWidth: 180, gap: 4 },
  title: { color: '#FFF0DF', fontSize: 14, lineHeight: 20, fontWeight: '700' },
  message: { color: '#CDB9A7', fontSize: 11, lineHeight: 17 },
  button: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    alignSelf: 'flex-start',
    borderRadius: 14,
    backgroundColor: '#D5B58C',
  },
  buttonPressed: { opacity: 0.82 },
  buttonText: { color: '#160905', fontSize: 12, fontWeight: '700' },
});
