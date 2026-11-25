import * as Notifications from 'expo-notifications';
import { fetchRecentUserGames, isGameFinished, type LichessGame } from '@lichessreview/review-core';

export class WatchSessionService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSeenId: string | null = null;

  public async start(
    username: string,
    onNewFinishedGame: (game: LichessGame) => void,
    intervalMs = 20000
  ): Promise<void> {
    this.stop();
    await Notifications.requestPermissionsAsync();

    // Seed baseline latest game
    try {
      const initial = await fetchRecentUserGames(username, { max: 1 });
      if (initial[0]) this.lastSeenId = initial[0].id;
    } catch {
      // ignore initial failure
    }

    this.timer = setInterval(async () => {
      try {
        const games = await fetchRecentUserGames(username, { max: 1 });
        const latest = games[0];
        if (!latest || !isGameFinished(latest)) return;
        if (this.lastSeenId && latest.id !== this.lastSeenId) {
          this.lastSeenId = latest.id;
          await Notifications.scheduleNotificationAsync({
            content: {
              title: 'Lichess Game Finished — Ready to Review!',
              body: `${latest.white.name} vs ${latest.black.name} (${latest.status})`,
              data: { gameId: latest.id },
            },
            trigger: null,
          });
          onNewFinishedGame(latest);
        }
      } catch {
        // retry next tick
      }
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
