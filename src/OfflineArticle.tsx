import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import type { Article } from './model';
import { readPackText } from './statePacks';
import { Button, color, styles } from './ui';

export function OfflineArticle({ article, back, openDownloads }:
  { article: Article; back: () => void; openDownloads: () => void }) {
  const [paragraphs, setParagraphs] = useState<string[]>();
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void readPackText(article, true).then(body => {
      if (!active) return;
      if (body) setParagraphs(body.match(/[\s\S]{1,2400}(?:\s|$)|[\s\S]{1,2400}/g) ?? [body]);
      else setMessage('Full article text is unavailable. Download or update the state pack to read it offline.');
    }).catch(() => {
      if (active) setMessage('Could not open the downloaded article.');
    });
    return () => { active = false; };
  }, [article]);

  return <FlatList
    data={paragraphs}
    keyExtractor={(_, index) => String(index)}
    contentContainerStyle={styles.body}
    ListHeaderComponent={<>
      <View style={styles.row}><Button label="Back to hint" onPress={back} /></View>
      <Text accessibilityRole="header" style={styles.title}>{article.title}</Text>
      <Text style={styles.small}>Wikipedia contributors · CC BY-SA 4.0</Text>
      {message ? <>
        <Text style={styles.copy} accessibilityLiveRegion="polite">{message}</Text>
        <View style={styles.row}><Button label="Downloads" onPress={openDownloads} /></View>
      </> : !paragraphs && <ActivityIndicator color={color.accent} accessibilityLabel="Loading article" />}
    </>}
    renderItem={({ item }) => <Text style={styles.fact}>{item.trim()}</Text>}
  />;
}
