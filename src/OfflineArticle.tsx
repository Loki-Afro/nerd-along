import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Linking, StyleSheet, Text, View } from 'react-native';
import type { Article } from './model';
import { readPackText } from './statePacks';
import { Button, color, styles } from './ui';
import { articleBlocks, ArticleBlock, articleTextParts } from './articleText';

export function OfflineArticle({ article, back, openDownloads }:
  { article: Article; back: () => void; openDownloads: () => void }) {
  const [blocks, setBlocks] = useState<ArticleBlock[]>();
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    setBlocks(undefined);
    setMessage('');
    void readPackText(article, true).then(body => {
      if (!active) return;
      if (body) setBlocks(articleBlocks(body));
      else setMessage('Full article text is unavailable. Download or update the state pack to read it offline.');
    }).catch(() => {
      if (active) setMessage('Could not open the downloaded article.');
    });
    return () => { active = false; };
  }, [article]);

  return <FlatList
    data={blocks}
    keyExtractor={(_, index) => String(index)}
    contentContainerStyle={styles.body}
    ListHeaderComponent={<>
      <View style={styles.row}><Button label="Back to hint" onPress={back} /></View>
      <View style={readerStyles.header}>
        <Text accessibilityRole="header" style={styles.title}>{article.title}</Text>
        <Text style={styles.small}>Wikipedia contributors · CC BY-SA 4.0</Text>
      </View>
      {message ? <>
        <Text style={styles.copy} accessibilityLiveRegion="polite">{message}</Text>
        <View style={styles.row}><Button label="Downloads" onPress={openDownloads} /></View>
      </> : !blocks && <ActivityIndicator color={color.accent} accessibilityLabel="Loading article" />}
    </>}
    renderItem={({ item }) => <Text selectable accessibilityRole={item.kind === 'heading' ? 'header' : undefined}
      style={[readerStyles.text, item.kind === 'heading' && readerStyles.heading,
        item.kind === 'heading' && item.level === 3 && readerStyles.subheading,
        item.kind === 'list' && readerStyles.list]}>
      {articleTextParts(item.text).map((part, index) => typeof part === 'string' ? part : <Text key={index}
        accessibilityRole="link" style={readerStyles.link} onPress={() => {
          void Linking.openURL(part.url).catch(() => Alert.alert('Could not open link', part.url));
        }}>{part.text}</Text>)}
    </Text>}
  />;
}

const readerStyles = StyleSheet.create({
  header: { gap: 8, marginTop: 16, marginBottom: 8 },
  text: { color: color.text, fontSize: 17, lineHeight: 28 },
  heading: { fontSize: 23, lineHeight: 31, fontWeight: '700', marginTop: 12 },
  subheading: { fontSize: 20, lineHeight: 28 },
  list: { marginLeft: 12 },
  link: { color: color.accent, textDecorationLine: 'underline' },
});
