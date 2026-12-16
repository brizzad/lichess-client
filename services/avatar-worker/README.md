# Outpost Avatar Service (Cloudflare Worker)

A lightweight, free-tier Cloudflare Worker that hosts Outpost user profile pictures so other Outpost users see them on `lichess.org`.

## Security & Fair Play
- **Zero spoofing:** `PUT /v1/avatar` and `DELETE /v1/avatar` verify the caller's Lichess OAuth Bearer token directly against `https://lichess.org/api/account` and derive the username from Lichess.
- **Safe images only:** Magic-byte validation allows only PNG, JPEG, and WebP up to 128 KB (SVG is rejected).
- **Fast batching:** Clients resolve all usernames visible on a page in a single `GET /v1/avatars/batch?users=a,b,c` call.

## Deploy (Cloudflare Free Tier)

1. Install Wrangler:
   ```bash
   cd services/avatar-worker
   npm install
   ```
2. Create a KV namespace (no credit card required):
   ```bash
   npx wrangler login
   npx wrangler kv namespace create AVATARS
   ```
   Copy the returned `id` into `wrangler.toml` under `[[kv_namespaces]]`.
   *(Optional: uncomment `[[r2_buckets]]` in `wrangler.toml` to store image blobs in R2 while keeping metadata in KV.)*
3. Deploy:
   ```bash
   npm run deploy
   ```
4. *(Optional, for voice chat)* Add the voice secrets before deploying. See [VOICE_CHAT.md](../../VOICE_CHAT.md#running-the-server).
5. Copy your deployed worker URL (e.g. `https://lichess-client-avatars.<subdomain>.workers.dev`) into `DEFAULT_AVATAR_SERVICE_URL` in `packages/review-core/src/avatars.ts` — or paste it directly into **Outpost → Settings → Profile Picture → Avatar Server URL**.

## Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | None | Health check |
| `GET` | `/v1/avatars/batch?users=a,b` | None | Batch lookup for both avatars & custom badges (up to 100 usernames) |
| `GET` | `/v1/avatars/:username` | None | Serves the user's raw avatar image |
| `GET` | `/v1/badges/:username` | None | Returns custom Outpost badges for a user |
| `PUT` | `/v1/avatar` | `Bearer <lichess_token>` | Uploads/replaces the signed-in user's avatar |
| `DELETE` | `/v1/avatar` | `Bearer <lichess_token>` | Removes the signed-in user's avatar |
| `PUT` | `/v1/admin/badges/:username` | `Bearer <ADMIN_SECRET>` | Grants custom badges (e.g. `{"badges":["DEV","YT","TW"]}`). Official chess titles (`GM`, `IM`, etc.) are rejected. |
| `DELETE` | `/v1/admin/badges/:username` | `Bearer <ADMIN_SECRET>` | Removes all custom badges from a user |
| `DELETE` | `/v1/admin/avatars/:username` | `Bearer <ADMIN_SECRET>` | Removes a user's avatar immediately (moderation takedown) |
| `GET` | `/v1/admin/bans/:username` | `Bearer <ADMIN_SECRET>` | Checks whether a user is banned from uploading avatars |
| `PUT` | `/v1/admin/bans/:username` | `Bearer <ADMIN_SECRET>` | Bans a user from uploading avatars (`{"reason":"..."}`) and purges any existing avatar |
| `DELETE` | `/v1/admin/bans/:username` | `Bearer <ADMIN_SECRET>` | Lifts an avatar upload ban |
| `GET` | `/v1/staff/me` | `Bearer <lichess_token>` | Returns verified staff role (`owner`, `moderator`, `helper`, `user`), permissions, and tag visibility |
| `PUT` | `/v1/staff/tag` | `Bearer <lichess_token>` | Lets Moderators/Helpers/Owner toggle their `MOD` or `HELPER` badge visibility |
| `POST` | `/v1/reports` | `Bearer <lichess_token>` | Submits an Outpost report (`pfp`, `theme`, `plugin`, `badge`, `voice`, `other`) to `user` or `helper` queue |
| `GET` / `PATCH` | `/v1/reports` | `Bearer <lichess_token>` | Lists and resolves/dismisses reports (Owner/Mod see all; Helpers see Helper Reports) |
| `GET` | `/v1/staff/users/:username` | `Bearer <lichess_token>` | Looks up a user's PFP, badges, role, and ban status (Owner/Mod) |
| `PUT` / `DELETE` | `/v1/staff/avatars/:username` | `Bearer <lichess_token>` | Changes or removes any user's PFP (Owner/Mod; Mods cannot touch Owner/Mods) |
| `POST` / `DELETE` | `/v1/staff/plugins/revoke` | `Bearer <lichess_token>` | Immediately revokes a plugin live (Owner/Mod) or lifts a takedown (Owner only) |
| `GET` | `/v1/plugins/revoked` | None | Public live revocation feed merged by Outpost with GitHub `revoked.json` |
| `GET` / `PUT` | `/v1/staff/roles/:username` | `Bearer <lichess_token>` | Lists staff roster and assigns/removes `moderator` or `helper` roles (Owner `brizzad` only) |
| `GET` | `/v1/staff/audit` | `Bearer <lichess_token>` | Lists recent staff moderation actions (Owner/Mod) |
| `POST` | `/v1/voice/eligibility`, `/v1/voice/ticket` | `Bearer <lichess_token>` | Voice chat checks and room tickets. See [VOICE_CHAT.md](../../VOICE_CHAT.md#endpoints) |
| `GET` | `/v1/voice/ws?ticket=…` | Ticket | Voice chat room (WebSocket) |
| `GET` | `/v1/plugins/stats` | None | Download and like totals for every directory plugin |
| `POST` | `/v1/plugins/:id/install` | None | Counts an install (`{"installId":"<32 hex>"}`); each device counts once per plugin and only a hash of the id is stored |
| `GET` | `/v1/plugins/likes/me` | `Bearer <lichess_token>` | The plugins the signed-in account liked |
| `PUT` / `DELETE` | `/v1/plugins/:id/like` | `Bearer <lichess_token>` | Likes or unlikes a directory plugin (banned accounts are refused) |

Likes and download counts only accept plugins that are in `plugins/registry.json`. Every counter lives in one SQLite-backed Durable Object (`PluginStats`, binding `PLUGIN_STATS`, in `src/pluginStats.ts`), which applies updates one at a time, so simultaneous installs or likes are never lost. Counting writes nothing to KV. Each counted install or like is two Durable Object row writes, and the free plan allows 100,000 a day. The first deploy with this object imports the earlier KV data by itself: the totals in `plugin-stats:v1` are copied once, and old device and like records are read from KV the first time that device or account comes back, so nothing is counted twice. Those KV keys are only read now and can be deleted once the import is no longer needed.

### Granting Custom Badges

Set an admin secret once:
```bash
npx wrangler secret put ADMIN_SECRET
```
Then grant one or more custom titles (`DEV`, `MOD`, `CONTRIB`, `YT`, `TW`, `CREATOR`, `COACH`, `SUPPORTER`, `VIP`):
```bash
curl -X PUT https://lichess-client-avatars.brizzad.workers.dev/v1/admin/badges/YourUsername \
  -H "Authorization: Bearer $ADMIN_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"badges":["DEV","YT","TW"]}'
```
