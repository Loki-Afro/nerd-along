import { useEffect, useState } from 'react';
import { Alert, AppState, Switch, Text, View } from 'react-native';
import { ACTIVITY_KINDS, ActivityPreferences } from './model';
import { activityStatus, disableActivityDetection, enableActivityDetection, observeActivity } from './activity';
import { Button, color, Panel, styles } from './ui';

const labels = {
  stationary: 'Stationary', walking: 'Walking', running: 'Running',
  cycling: 'Cycling', vehicle: 'In a vehicle', unknown: 'Unknown',
};

export function ActivitySettings({ preferences, onChange, back }:
  { preferences: ActivityPreferences; onChange: (value: ActivityPreferences) => void; back: () => void }) {
  const [status, setStatus] = useState(activityStatus);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const subscription = observeActivity(setStatus);
    const app = AppState.addEventListener('change', state => { if (state === 'active') setStatus(activityStatus()); });
    return () => { subscription?.remove(); app.remove(); };
  }, []);

  async function toggle(enabled: boolean) {
    setBusy(true);
    try {
      if (enabled) {
        if (!await enableActivityDetection()) {
          Alert.alert('Activity detection is off', 'Allow physical activity access to enable automatic detection.');
          return;
        }
      } else {
        await disableActivityDetection();
      }
      onChange({ ...preferences, enabled });
      setStatus(activityStatus());
    } catch (error) {
      if (enabled) await disableActivityDetection().catch(() => undefined);
      Alert.alert('Could not change activity detection', error instanceof Error ? error.message : 'Try again.');
    } finally { setBusy(false); }
  }

  return <>
    <View style={styles.row}><Button label="Back to Settings" onPress={back} /></View>
    <Text accessibilityRole="header" style={styles.title}>Activity detection</Text>
    <Panel>
      <View style={styles.between}>
        <View style={[styles.stack, { flex: 1 }]}>
          <Text style={styles.subtitle}>Automatic detection</Text>
          <Text style={styles.small}>Allow discoveries based on your activity.</Text>
        </View>
        <Switch accessibilityLabel="Automatic detection" disabled={busy} value={preferences.enabled}
          trackColor={{ false: color.line, true: '#7C945A' }} thumbColor={preferences.enabled ? color.accent : color.muted}
          onValueChange={enabled => { void toggle(enabled); }} />
      </View>
    </Panel>
    {preferences.enabled ? <>
      <View style={styles.between}>
        <Text style={styles.fact}>Current activity</Text>
        <Text style={styles.fact}>{labels[status.activity]}</Text>
      </View>
      {!status.enabled && <Text style={styles.small}>
        Activity detection is unavailable. Your Unknown preference applies.
      </Text>}
      <Panel>
        <Text style={styles.subtitle}>Allow discoveries while</Text>
        {ACTIVITY_KINDS.map(kind => <View key={kind} style={styles.between}>
          <View style={[styles.stack, { flex: 1 }]}>
            <Text style={styles.fact}>{labels[kind]}</Text>
            {kind === 'unknown' && <Text style={styles.small}>When the activity cannot be determined.</Text>}
          </View>
          <Switch accessibilityLabel={labels[kind]} value={preferences.allowed[kind]}
            trackColor={{ false: color.line, true: '#7C945A' }} thumbColor={preferences.allowed[kind] ? color.accent : color.muted}
            onValueChange={allowed => onChange({ ...preferences, allowed: { ...preferences.allowed, [kind]: allowed } })} />
        </View>)}
      </Panel>
      <Text style={styles.small}>Pause and Snooze still apply.</Text>
    </> : <Text style={styles.copy}>Enable to choose when discoveries appear. Android will ask for physical activity access.</Text>}
  </>;
}
