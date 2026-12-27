import React, { useReducer } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { initial, receipt, reduce, slots } from './booking';

export default function App() {
  const [state, dispatch] = useReducer(reduce, undefined, initial);
  const choosing = state.phase === 'select';
  const confirmation = receipt(state);
  const status = choosing ? 'Choose a time for a 30-minute site visit.'
    : confirmation ? 'One appointment is on the calendar.'
    : state.lookups ? 'No matching confirmation. Keep this request open for review.'
    : 'The reply was lost. Retry your request or look up the original visit.';

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.panel}>
        <Text style={styles.label}>FIELD VISITS   /   DEMO</Text>
        <Text accessibilityRole="header" style={styles.title}>Book a visit</Text>
        <Text style={styles.body}>Tuesday · 30 minutes · Eastern time</Text>
        <View style={styles.options}>
          {slots.map(slot => (
            <Pressable key={slot} accessibilityRole="radio" disabled={!choosing}
              accessibilityState={{ checked: slot === state.slot, disabled: !choosing }}
              onPress={() => dispatch({ type: 'choose', slot })}
              style={[styles.choice, slot === state.slot && styles.selected]}>
              <Text style={styles.choiceText}>{slot}</Text>
              <Text style={styles.label}>{slot === state.slot ? 'Selected' : ''}</Text>
            </Pressable>
          ))}
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.body}>{status}</Text>
        {confirmation ? (
          <View accessibilityLiveRegion="polite" style={styles.receipt}>
            <Text style={styles.receiptLabel}>✓  VISIT CONFIRMED</Text>
            <Text style={styles.time}>Tuesday · {confirmation.slot}</Text>
            <Text style={styles.detail}>{confirmation.requestId} · 30 minutes · ET</Text>
            <Text style={styles.detail}>{confirmation.confirmedBy === 'lookup'
              ? 'Found the original visit without resubmitting.'
              : confirmation.confirmedBy === 'retry' ? 'Retry matched your original visit.'
              : 'Confirmed on the first request.'}</Text>
          </View>
        ) : !state.lookups && (
          <Pressable accessibilityRole="button" style={styles.primary}
            onPress={() => dispatch({ type: 'book', loseResponse: false })}>
            <Text style={styles.primaryText}>{choosing ? 'Confirm visit' : 'Retry confirmation'}</Text>
          </Pressable>
        )}
        {state.phase === 'uncertain' && (
          <Pressable accessibilityRole="button" style={styles.alt}
            onPress={() => dispatch({ type: 'lookup' })}>
            <Text style={styles.link}>Look up existing visit</Text>
          </Pressable>
        )}
        {choosing && (
          <Pressable accessibilityRole="button" style={styles.alt}
            onPress={() => dispatch({ type: 'book', loseResponse: true })}>
            <Text style={styles.link}>Simulate a lost response</Text>
          </Pressable>
        )}
        <View style={styles.trace}>
          <Text style={styles.label}>SIMULATED SERVER</Text>
          <Text style={styles.body}>Booking requests    {state.attempts}</Text>
          <Text style={styles.body}>Status checks    {state.lookups}</Text>
          <Text style={styles.body}>Visits booked    {state.visits.length}</Text>
          <Text style={styles.body}>Request ID    {state.visits[0]?.requestId ?? '—'}</Text>
        </View>
        <Pressable accessibilityRole="button" style={styles.alt} onPress={() => dispatch({ type: 'reset' })}>
          <Text style={styles.link}>Reset demo</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, alignItems: 'center', backgroundColor: '#e7f1ef', paddingTop: 52, paddingBottom: 48, paddingHorizontal: 14 },
  panel: { backgroundColor: '#ffffff', maxWidth: 460, width: '100%', borderRadius: 24, padding: 24 },
  label: { color: '#006657', letterSpacing: 1, fontSize: 13, fontWeight: '700' },
  title: { marginVertical: 10, color: '#102b38', fontSize: 34, fontWeight: '700' },
  body: { color: '#304e5a', fontSize: 17, lineHeight: 25 },
  options: { gap: 9, marginVertical: 22 },
  choice: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: '#c8d7d4', padding: 15 },
  selected: { borderColor: '#006957', backgroundColor: '#ecf9f4' },
  choiceText: { fontSize: 17, color: '#102b38', fontWeight: '600' },
  primary: { backgroundColor: '#006957', borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 18 },
  receipt: { borderRadius: 12, padding: 18, backgroundColor: '#103e38', gap: 7, marginTop: 18 },
  receiptLabel: { fontSize: 13, color: '#dcfa78', letterSpacing: 1, fontWeight: '700' },
  time: { fontSize: 24, fontWeight: '700', color: 'white' },
  detail: { fontSize: 16, color: '#daeee7', lineHeight: 22 },
  primaryText: { color: 'white', fontWeight: '700', fontSize: 17 },
  alt: { paddingVertical: 15, alignItems: 'center' },
  link: { color: '#006957', fontWeight: '600', fontSize: 16, textDecorationLine: 'underline' },
  trace: { padding: 16, backgroundColor: '#f0f6f5', borderRadius: 13, marginTop: 14, gap: 4 }
});
