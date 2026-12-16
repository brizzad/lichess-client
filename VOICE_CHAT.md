# Voice chat

Outpost players can talk to their opponent during a game when both have Outpost. It works like chess.com's voice chat: nothing connects until one player asks and the other accepts.

It is in the **desktop app** only for now (see [Not yet](#not-yet)).

## For players

1. Turn it on in **Plugins → Client Settings → Voice chat requests**:
   - **Off** (the default): nobody can ask you, and you can't ask anyone.
   - **People I follow**: only players you follow on Lichess can ask you.
   - **Everyone**: any opponent with Outpost voice chat can ask you.
2. Sign in with Lichess in the app. If you signed in before voice chat existed, sign out and in again: voice chat needs two read-only permissions (see [Safety](#safety)).
3. During a game, if your opponent also allows it, a card in the bottom-right corner offers **Ask to voice chat**. Your opponent sees **Accept**, **Decline** or **Block**.
4. During the call you can **Mute**, **Leave** or **Report**. Reporting ends the call, blocks the player and sends a report to the Outpost moderators.

You can unblock players in the same settings section. The call ends when you leave the game page, or 10 minutes after the game ends.

## Safety

| Rule | Why |
|---|---|
| Off by default; you choose Off, People I follow or Everyone | Nobody gets voice requests they didn't sign up for |
| Nothing connects until the other player accepts | The chess.com-style "request to chat" |
| A request rings for 30 seconds, then lapses | No lingering prompts |
| Each player can ask at most twice per game. After a decline, the declined player can't ask again that game | No pestering |
| Only the two players of a game can join its room | Checked against Lichess's own record of the game. Spectators and third accounts are refused |
| Games against the computer or anonymous players don't qualify | Both sides must be real, signed-in accounts |
| Refused for Lichess **kid mode** accounts | Read with the `preference:read` scope |
| Needs an account at least 7 days old with 10 rated games | Makes throwaway accounts less useful. Change `VOICE_MIN_ACCOUNT_AGE_DAYS` / `VOICE_MIN_RATED_GAMES` in `services/avatar-worker/src/voice.ts` |
| Refused for accounts Lichess marked for ToS violations and accounts Outpost banned | Same ban list as profile pictures |
| Audio always goes through Cloudflare's TURN relay | Neither player learns the other's IP address. If the relay isn't available, the call doesn't start; it never falls back to a direct connection |
| Audio is never recorded or stored | The Outpost server only passes connection setup between the two apps; audio goes through the relay |
| Block and Report on every call | Blocked players are refused before they can ask again |
| Accept/Decline can't be clicked by scripts | The card ignores synthetic clicks and lives in a closed shadow root, so Lichess page scripts and plugins can't accept a call for you |
| The microphone is only opened after both players accept, and closed when the call ends | Lichess blocks the microphone on its own pages, so audio runs in a hidden Outpost window that only gets the microphone for calls |

Fair play: voice chat only connects the two opponents, never a third person, so it can't be used to get outside help.

The `follow:read` scope is only used for the **People I follow** setting.

## Running the server

Voice chat uses the Outpost service in `services/avatar-worker`. It needs three secrets and one Durable Object binding (already in `wrangler.toml`):

```bash
cd services/avatar-worker
npx wrangler secret put VOICE_TICKET_SECRET   # any long random string, e.g. `openssl rand -hex 32`
npx wrangler secret put TURN_KEY_ID           # a Cloudflare Realtime TURN key id
npx wrangler secret put TURN_KEY_API_TOKEN    # that key's secret
npm run deploy
```

Create the TURN key in the Cloudflare dashboard (**Realtime → TURN Server**) or through the API. The key's secret is shown only once.

Without `VOICE_TICKET_SECRET` the service answers that voice chat isn't set up. Without the TURN key, players can ask and accept, but the call won't start.

Costs (Cloudflare, December 2026):
- **TURN relay**: $0.05 per GB relayed. A voice call uses about 30 MB per hour, so roughly $0.0015 per call-hour.
- **Durable Objects**: one small room per game. Rooms use the hibernation API, so an idle connection doesn't bill compute time.

### Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/v1/voice/eligibility` | `Bearer <lichess_token>` | Whether this account may use voice chat (`code`: `signin`, `reauth`, `kid`, `new-account`, `few-games`, `flagged`, `banned`) |
| `POST` | `/v1/voice/ticket` | `Bearer <lichess_token>` | `{"gameId","mode":"following"\|"everyone"}` → a 2-minute ticket for that game's room, after the game and account checks |
| `GET` | `/v1/voice/ws?ticket=…` | Ticket | WebSocket to the game's room |

Room messages (JSON over the WebSocket): the app sends `request`, `cancel`, `accept`, `decline`, `end`, `signal` (WebRTC offer/answer/candidate, only while a call is live) and `ping`. The room sends `state`, `start` (relay servers and who makes the offer), `signal`, `declined`, `no-answer`, `cancelled`, `ended` and `error`.

## Not yet

- **Browser extension**: Lichess blocks the microphone on lichess.org, so the extension would need its own audio page (an offscreen document).
- **Android**: needs a native microphone permission and audio session.
- **Lichess sign-in outside desktop**: the extension and Android have no Lichess sign-in yet, which voice chat needs.
- **Rematches**: a rematch is a new game, so the call ends and you ask again.
- **Streamer mode**: for example, letting a streamer pre-approve the viewers they challenge.
