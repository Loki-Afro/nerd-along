import { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';

export const color = {
  background: '#101611', panel: '#19241B', inset: '#131D15', line: '#2F4132',
  text: '#F3F4E9', muted: '#B1C0AC', accent: '#D4EC9E', ink: '#1C2A13', alert: '#FFBC9F',
};

export function Button({ label, onPress, variant = 'secondary', disabled = false }:
  { label: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'plain'; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.button, styles[variant], (pressed || disabled) && styles.dim]}>
      <Text style={[styles.buttonText, variant === 'primary' && styles.buttonInk]}>{label}</Text>
    </Pressable>
  );
}

export function Segment<T extends string>({ options, value, onChange }:
  { options: { id: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <View style={styles.group}>
      {options.map(option => (
        <Pressable accessibilityRole="button" accessibilityState={{ selected: option.id === value }}
          key={option.id} onPress={() => onChange(option.id)} style={[styles.segment, option.id === value && styles.selected]}>
          <Text style={[styles.segmentText, option.id === value && styles.segmentSelectedText]}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return <View style={styles.panel}>{children}</View>;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={color.muted} {...props} style={styles.input} />
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.background },
  body: { padding: 20, paddingTop: 16, paddingBottom: 30, gap: 18, width: '100%', maxWidth: 650, alignSelf: 'center' },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', borderBottomColor: color.line, borderBottomWidth: StyleSheet.hairlineWidth },
  wordmark: { color: color.text, fontSize: 17, fontWeight: '700' },
  label: { color: color.accent, fontSize: 12, fontWeight: '700', letterSpacing: 0.6 },
  title: { color: color.text, fontSize: 34, fontWeight: '700', letterSpacing: -1.2 },
  subtitle: { color: color.text, fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  copy: { color: color.muted, fontSize: 15, lineHeight: 23 },
  fact: { color: color.text, fontSize: 16, lineHeight: 25 },
  small: { color: color.muted, fontSize: 13, lineHeight: 19 },
  error: { color: color.alert, fontSize: 14, lineHeight: 21 },
  row: { flexDirection: 'row', gap: 9, flexWrap: 'wrap' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  stack: { gap: 8 },
  panel: { backgroundColor: color.panel, borderWidth: 1, borderColor: color.line, borderRadius: 20, padding: 17, gap: 12 },
  button: { minHeight: 46, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 15, paddingVertical: 9,
    borderRadius: 12, borderWidth: 1 },
  primary: { backgroundColor: color.accent, borderColor: color.accent },
  secondary: { backgroundColor: color.inset, borderColor: color.line },
  plain: { borderColor: 'transparent' },
  dim: { opacity: 0.5 },
  buttonText: { color: color.accent, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  buttonInk: { color: color.ink },
  group: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: color.inset, borderRadius: 12 },
  segment: { flex: 1, paddingHorizontal: 4, paddingVertical: 10, minHeight: 44, borderRadius: 9,
    alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: color.accent },
  segmentText: { color: color.muted, fontWeight: '700', fontSize: 13, textAlign: 'center' },
  segmentSelectedText: { color: color.ink },
  field: { gap: 7 },
  input: { color: color.text, backgroundColor: color.inset, borderRadius: 11, borderWidth: 1, borderColor: color.line,
    minHeight: 47, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  nav: { paddingHorizontal: 8, flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.line },
  tab: { flex: 1, minHeight: 58, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabIcon: { color: color.muted, fontSize: 21 },
  tabText: { color: color.muted, fontSize: 12, fontWeight: '700' },
  active: { color: color.accent },
  hero: { borderRadius: 24, borderWidth: 1, borderColor: '#4C6347', backgroundColor: '#243921',
    minHeight: 205, padding: 21, gap: 11, justifyContent: 'flex-end', overflow: 'hidden' },
  heroArt: { position: 'absolute', right: -16, top: -34, width: 185, height: 185, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderRadius: 160, borderWidth: 1, borderColor: '#6C865B' },
  heroNeedle: { color: '#A8C784', fontSize: 36, opacity: 0.7 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: color.line },
});
