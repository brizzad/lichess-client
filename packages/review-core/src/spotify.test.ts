import { describe, it, expect } from 'vitest';
import {
  normalizeSpotifyPlayback,
  pickAlbumArt,
  isSafeSpotifyImageUrl,
  isValidSpotifyClientId,
  formatTrackTime,
} from './spotify.js';

const track = {
  is_playing: true,
  progress_ms: 61_000,
  currently_playing_type: 'track',
  device: { name: 'Laptop', is_restricted: false },
  actions: { disallows: { skipping_prev: true, pausing: false } },
  item: {
    name: 'Clair de Lune',
    duration_ms: 300_000,
    external_urls: { spotify: 'https://open.spotify.com/track/abc' },
    artists: [{ name: 'Debussy' }, { name: 'Someone' }],
    album: {
      images: [
        { url: 'https://i.scdn.co/image/640', width: 640 },
        { url: 'https://i.scdn.co/image/300', width: 300 },
        { url: 'https://i.scdn.co/image/64', width: 64 },
      ],
    },
  },
};

describe('spotify helpers', () => {
  it('reads a playing track', () => {
    const n = normalizeSpotifyPlayback(track);
    expect(n).toMatchObject({
      hasItem: true,
      isPlaying: true,
      kind: 'track',
      title: 'Clair de Lune',
      subtitle: 'Debussy, Someone',
      url: 'https://open.spotify.com/track/abc',
      artUrl: 'https://i.scdn.co/image/64',
      progressMs: 61_000,
      durationMs: 300_000,
      deviceName: 'Laptop',
      disallows: ['skipping_prev'],
    });
  });

  it('handles nothing playing, podcasts and ads', () => {
    expect(normalizeSpotifyPlayback(null).hasItem).toBe(false);
    const ep = normalizeSpotifyPlayback({
      currently_playing_type: 'episode',
      is_playing: false,
      item: { name: 'Ep 1', duration_ms: 1000, show: { name: 'Chess Pod' }, images: [{ url: 'https://i.scdn.co/x', width: 300 }] },
    });
    expect(ep).toMatchObject({ kind: 'episode', subtitle: 'Chess Pod', artUrl: 'https://i.scdn.co/x' });
    expect(normalizeSpotifyPlayback({ currently_playing_type: 'ad', is_playing: true, item: null })).toMatchObject({
      hasItem: true,
      title: 'Advertisement',
    });
  });

  it('only accepts Spotify-hosted art and links', () => {
    expect(isSafeSpotifyImageUrl('https://i.scdn.co/image/1')).toBe(true);
    expect(isSafeSpotifyImageUrl('http://i.scdn.co/image/1')).toBe(false);
    expect(isSafeSpotifyImageUrl('https://evil.example/i.scdn.co')).toBe(false);
    expect(pickAlbumArt([{ url: 'https://evil.example/a.png', width: 64 }])).toBeNull();
    const n = normalizeSpotifyPlayback({ ...track, item: { ...track.item, external_urls: { spotify: 'javascript:alert(1)' } } });
    expect(n.url).toBeNull();
  });

  it('validates client ids and formats times', () => {
    expect(isValidSpotifyClientId('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isValidSpotifyClientId('nope')).toBe(false);
    expect(formatTrackTime(61_000)).toBe('1:01');
  });
});
