import { extractLichessGameId, fetchRecentUserGames, isGameFinished } from '@lichessreview/review-core';
import { checkForExtensionUpdate } from './updater';

const POLL_ALARM = 'lichessreview-poll-games';
const UPDATE_ALARM = 'lichessreview-check-update';

interface StoredWatcherConfig {
  lichessUsername?: string;
  lichessToken?: string;
  lastSeenGameId?: string;
  lastSeenUsername?: string;
  autoOpen?: boolean;
  gameReviewEnabled?: boolean;
  updateManifestUrl?: string;
}

const recentOpenedGames = new Map<string, number>();
const OPEN_DEDUPE_MS = 15_000;

function openReviewTab(gameId: string, dedupe = false): void {
  const now = Date.now();
  if (dedupe) {
    const prev = recentOpenedGames.get(gameId);
    if (prev && now - prev < OPEN_DEDUPE_MS) return;
  }
  recentOpenedGames.set(gameId, now);
  const url = chrome.runtime.getURL(`review.html?gameId=${encodeURIComponent(gameId)}`);
  chrome.tabs.create({ url });
}

async function getStoredLichessToken(): Promise<string | undefined> {
  const localRes = (await chrome.storage.local.get(['lichessToken'])) as { lichessToken?: string };
  if (localRes.lichessToken?.trim()) {
    return localRes.lichessToken.trim();
  }
  // One-time migration from legacy sync storage to local-only storage
  const syncRes = (await chrome.storage.sync.get(['lichessToken'])) as { lichessToken?: string };
  if (syncRes.lichessToken?.trim()) {
    const migrated = syncRes.lichessToken.trim();
    await chrome.storage.local.set({ lichessToken: migrated });
    await chrome.storage.sync.remove('lichessToken');
    return migrated;
  }
  return undefined;
}

async function ensureAlarms(): Promise<void> {
  const existingPoll = await chrome.alarms.get(POLL_ALARM);
  if (!existingPoll) {
    chrome.alarms.create(POLL_ALARM, { periodInMinutes: 1 });
  }
  const existingUpdate = await chrome.alarms.get(UPDATE_ALARM);
  if (!existingUpdate) {
    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 720 }); // twice daily
  }
}

async function runUpdateCheckWithConfig(): Promise<void> {
  const cfg = (await chrome.storage.sync.get(['updateManifestUrl'])) as StoredWatcherConfig;
  await checkForExtensionUpdate(cfg.updateManifestUrl);
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarms();
  void runUpdateCheckWithConfig();
});

chrome.runtime.onStartup?.addListener(() => {
  void ensureAlarms();
  void runUpdateCheckWithConfig();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === UPDATE_ALARM) {
    await runUpdateCheckWithConfig();
    return;
  }

  if (alarm.name !== POLL_ALARM) return;
  const cfg = (await chrome.storage.sync.get([
    'lichessUsername',
    'lastSeenGameId',
    'lastSeenUsername',
    'autoOpen',
    'gameReviewEnabled',
  ])) as StoredWatcherConfig;

  if (cfg.gameReviewEnabled === false) return;

  const username = cfg.lichessUsername?.trim();
  if (!username) return;
  const normUser = username.toLowerCase();

  try {
    const token = await getStoredLichessToken();
    const games = await fetchRecentUserGames(username, {
      max: 1,
      token,
    });
    const latest = games[0];
    if (!latest || !isGameFinished(latest)) return;

    const sameUser = cfg.lastSeenUsername?.toLowerCase() === normUser;
    if (sameUser && cfg.lastSeenGameId && cfg.lastSeenGameId !== latest.id) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id, lastSeenUsername: normUser });
      if (cfg.autoOpen) {
        openReviewTab(latest.id, true);
      } else {
        chrome.notifications.create(`review:${latest.id}`, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icon.png'),
          title: 'Lichess Game Finished — Ready to Review!',
          message: `${latest.white.name} vs ${latest.black.name} (${latest.status}). Click to open Game Review.`,
        });
      }
    } else if (!sameUser || !cfg.lastSeenGameId) {
      await chrome.storage.sync.set({ lastSeenGameId: latest.id, lastSeenUsername: normUser });
    }
  } catch {
    // silent retry
  }
});

chrome.notifications.onClicked.addListener((notifId) => {
  if (notifId.startsWith('review:')) {
    const gameId = notifId.slice('review:'.length);
    openReviewTab(gameId, false);
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.id && sender.id !== chrome.runtime.id) return;
  if (msg?.type === 'OPEN_REVIEW' && typeof msg.gameId === 'string') {
    const safeGameId = extractLichessGameId(msg.gameId);
    if (safeGameId) {
      openReviewTab(safeGameId, Boolean(msg.auto));
    }
  } else if (msg?.type === 'OPEN_CLIENT') {
    const tab =
      msg.tab === 'settings' || msg.tab === 'directory' || msg.tab === 'submit'
        ? `?tab=${encodeURIComponent(msg.tab)}`
        : '';
    const url = chrome.runtime.getURL(`plugins.html${tab}`);
    chrome.tabs.create({ url });
  }
});
