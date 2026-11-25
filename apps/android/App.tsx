import React, { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import {
  analyzeGame,
  extractLichessGameId,
  fetchLichessGame,
  generateCoachGameReviewSummary,
  regradeReport,
  type GameReviewReport,
  type ReviewMode,
} from '@lichessreview/review-core';
import { AndroidHybridEvaluator } from './src/engine/androidEvaluator';
import { getAndroidReport, saveAndroidReport } from './src/storage/sqliteCache';
import { LICHESS_ANDROID_INJECT_JS } from './src/webview/lichessInjectScript';

const LICHESS_HOME_URL = 'https://lichess.org';
const ELO_PRESETS = [100, 400, 800, 1200, 1600, 2000];

export default function App() {
  const lichessWebViewRef = useRef<WebView | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);

  // In-app Game Review overlay state (opens seamlessly over Lichess without switching apps)
  const [reviewOpen, setReviewOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [report, setReport] = useState<GameReviewReport | null>(null);
  const [plyIdx, setPlyIdx] = useState(0);
  const [mode, setMode] = useState<ReviewMode>('classic');
  const [manualElo, setManualElo] = useState(800);

  const openInAppReview = async (rawId: string) => {
    const id = extractLichessGameId(rawId);
    if (!id) return;

    setReviewOpen(true);
    setStatusMsg(`Loading game ${id}...`);
    try {
      const cached = await getAndroidReport(id);
      if (cached) {
        setReport(cached);
        setPlyIdx(0);
        setStatusMsg('');
        return;
      }
      const game = await fetchLichessGame(id);
      const evaluator = new AndroidHybridEvaluator();
      const res = await analyzeGame(
        game,
        evaluator,
        { mode, manualElo },
        (p) => {
          setStatusMsg(`${p.stage}: ${p.completed}/${p.total}`);
        }
      );
      await saveAndroidReport(res);
      setReport(res);
      setPlyIdx(0);
      setStatusMsg('');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  // Handle Android hardware Back button: close Review sheet first, else go back in Lichess WebView
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reviewOpen) {
        setReviewOpen(false);
        return true;
      }
      if (canGoBack && lichessWebViewRef.current) {
        lichessWebViewRef.current.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [reviewOpen, canGoBack]);

  // Support Android Share Intent / Deep Links directly into the in-app Game Review
  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      if (url) {
        const id = extractLichessGameId(url);
        if (id) openInAppReview(id);
      }
    });
    const sub = Linking.addEventListener('url', (evt) => {
      const id = extractLichessGameId(evt.url);
      if (id) openInAppReview(id);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLichessMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string; gameId?: string };
      if (msg?.type === 'OPEN_REVIEW' && typeof msg.gameId === 'string') {
        void openInAppReview(msg.gameId);
      }
    } catch {
      // ignore non-JSON messages
    }
  };

  const handleModeChange = (nextMode: ReviewMode, nextElo = manualElo) => {
    setMode(nextMode);
    setManualElo(nextElo);
    if (report) {
      const updated = regradeReport(report, { mode: nextMode, manualElo: nextElo });
      setReport(updated);
      saveAndroidReport(updated).catch(() => {});
    }
  };

  const currentMove = report?.moves[plyIdx];
  const coachSummary = report ? generateCoachGameReviewSummary(report) : null;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" backgroundColor="#161512" />

      {/* Full-screen Lichess WebView with injected Fair-Play-guarded Game Review button */}
      <View style={[styles.webviewWrap, reviewOpen && styles.hidden]}>
        <WebView
          ref={lichessWebViewRef}
          source={{ uri: LICHESS_HOME_URL }}
          injectedJavaScript={LICHESS_ANDROID_INJECT_JS}
          onMessage={handleLichessMessage}
          onNavigationStateChange={(nav) => setCanGoBack(nav.canGoBack)}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsBackForwardNavigationGestures
          style={styles.webview}
        />
      </View>

      {/* Seamless In-App Game Review Overlay (no external app required) */}
      {reviewOpen && (
        <View style={styles.reviewSheet}>
          <View style={styles.reviewTopBar}>
            <TouchableOpacity style={styles.backBtn} onPress={() => setReviewOpen(false)}>
              <Text style={styles.backBtnText}>← Back to Lichess</Text>
            </TouchableOpacity>
            <Text style={styles.topBarTitle}>Game Review</Text>
            <View style={{ width: 90 }} />
          </View>

          <ScrollView contentContainerStyle={styles.container}>
            {/* Grading Mode Toggle */}
            <View style={styles.card}>
              <Text style={styles.label}>Coach & Grading Mode</Text>
              <View style={styles.row}>
                {(['classic', 'elo-auto', 'elo-manual'] as ReviewMode[]).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.pill, mode === m && styles.pillActive]}
                    onPress={() => handleModeChange(m)}
                  >
                    <Text style={[styles.pillText, mode === m && styles.pillTextActive]}>
                      {m === 'classic' ? 'Classic' : m === 'elo-auto' ? 'Elo Auto' : 'Manual Elo'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {mode === 'elo-manual' && (
                <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8 }]}>
                  {ELO_PRESETS.map((elo) => (
                    <TouchableOpacity
                      key={elo}
                      style={[styles.pill, manualElo === elo && styles.pillActive]}
                      onPress={() => handleModeChange('elo-manual', elo)}
                    >
                      <Text style={[styles.pillText, manualElo === elo && styles.pillTextActive]}>
                        {elo}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            {Boolean(statusMsg) && <Text style={styles.status}>{statusMsg}</Text>}

            {report && coachSummary && (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>
                  {report.white.name} ({report.summaryWhite.accuracy}%) vs {report.black.name} (
                  {report.summaryBlack.accuracy}%)
                </Text>
                <Text style={styles.sub}>
                  Est. Ratings: {report.summaryWhite.estimatedRating} /{' '}
                  {report.summaryBlack.estimatedRating}
                </Text>
                <Text style={styles.coachHeadline}>{coachSummary.resultLine}</Text>
                {coachSummary.didWell.map((line, i) => (
                  <Text key={i} style={styles.goodLine}>
                    + {line}
                  </Text>
                ))}
                <Text style={styles.focusLine}>- {coachSummary.workOn}</Text>
              </View>
            )}

            {report && currentMove && (
              <View style={styles.card}>
                <View style={styles.coachBox}>
                  <Text style={styles.coachHeadline}>
                    {currentMove.moveNumber}
                    {currentMove.color === 'w' ? '.' : '...'} {currentMove.san} —{' '}
                    {currentMove.coachHeadline}
                  </Text>
                  <Text style={styles.coachBody}>{currentMove.coachExplanation}</Text>
                  {currentMove.bestLineSan.length > 0 && (
                    <Text style={styles.pvText}>
                      Best Line: {currentMove.bestLineSan.join(' ')}
                    </Text>
                  )}
                  {currentMove.refutationLineSan.length > 0 &&
                    (currentMove.classificationEffective === 'inaccuracy' ||
                      currentMove.classificationEffective === 'mistake' ||
                      currentMove.classificationEffective === 'miss' ||
                      currentMove.classificationEffective === 'blunder') && (
                      <Text style={styles.threatText}>
                        Opponent Threat: {currentMove.refutationLineSan.slice(0, 3).join(' ')}
                      </Text>
                    )}
                </View>

                <View style={styles.row}>
                  <TouchableOpacity
                    style={[styles.btn, { flex: 1 }]}
                    onPress={() => setPlyIdx((i) => Math.max(0, i - 1))}
                  >
                    <Text style={styles.btnText}>◀ Prev</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.btn, { flex: 1 }]}
                    onPress={() => setPlyIdx((i) => Math.min(report.moves.length - 1, i + 1))}
                  >
                    <Text style={styles.btnText}>Next ▶</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </ScrollView>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#161512' },
  webviewWrap: { flex: 1 },
  hidden: { display: 'none' },
  webview: { flex: 1, backgroundColor: '#161512' },
  reviewSheet: { flex: 1, backgroundColor: '#161512' },
  reviewTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#1f1d1a',
    borderBottomWidth: 1,
    borderBottomColor: '#3a3733',
  },
  backBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    backgroundColor: '#302e2b',
  },
  backBtnText: { color: '#ececec', fontWeight: '700', fontSize: 13 },
  topBarTitle: { color: '#ececec', fontWeight: '800', fontSize: 15 },
  container: { padding: 14, gap: 12 },
  card: {
    backgroundColor: '#262421',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#3d3a36',
    gap: 8,
  },
  label: { fontSize: 12, color: '#a6a19a', fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  btn: {
    backgroundColor: '#302e2b',
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnText: { color: '#f0ece6', fontWeight: '700', fontSize: 13 },
  pill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#302e2b',
  },
  pillActive: { backgroundColor: '#81b64c' },
  pillText: { color: '#f0ece6', fontSize: 12, fontWeight: '700' },
  pillTextActive: { color: '#111' },
  status: { color: '#81b64c', fontWeight: '600', fontSize: 13 },
  sectionTitle: { color: '#f0ece6', fontSize: 15, fontWeight: '800' },
  sub: { color: '#a6a19a', fontSize: 12 },
  goodLine: { color: '#a4d96c', fontSize: 13, lineHeight: 19 },
  focusLine: { color: '#f0b86c', fontSize: 13, lineHeight: 19 },
  coachBox: {
    backgroundColor: '#302e2b',
    borderLeftWidth: 4,
    borderLeftColor: '#81b64c',
    padding: 12,
    borderRadius: 8,
    gap: 5,
  },
  coachHeadline: { color: '#f0ece6', fontWeight: '800', fontSize: 14 },
  coachBody: { color: '#f0ece6', fontSize: 13, lineHeight: 19 },
  pvText: { color: '#81b64c', fontSize: 12, marginTop: 4, fontWeight: '600' },
  threatText: { color: '#e06c75', fontSize: 12, marginTop: 2, fontWeight: '600' },
});
