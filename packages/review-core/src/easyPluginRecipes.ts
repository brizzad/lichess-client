/** Ready-made Easy Scripting API recipes and the named page areas `Outpost.hide()` accepts. */

export interface EasyScriptRecipe {
  id: string;
  title: string;
  category: 'analysis' | 'theme' | 'utility' | 'training';
  description: string;
  code: string;
}

export const EASY_HIDE_TARGETS: Record<string, string> = {
  chat: '.mchat, .chat__members, .mchat__say',
  blog: '.lobby__blog, .blog-card',
  spotlights: '.lobby__spotlights, .lobby__streams',
  'lobby-feed': '.lobby__feed, .lobby__timeline',
  ratings: '.user-link .rating, rating, .ruser-top rating, .ruser-bottom rating',
  footer: '.site-footer, #footer',
  'top-banner': '.site-banner, .announcement',
  tournaments: '.lobby__tournaments-simuls',
};

export const EASY_SCRIPT_RECIPES: EasyScriptRecipe[] = [
  {
    id: 'distraction-free',
    title: 'Distraction-Free Focus',
    category: 'theme',
    description: 'Hides chat, blog cards, and spotlights while darkening the background for deep focus.',
    code: `// Distraction-Free Focus (Easy Scripting API)
Outpost.setBackground('#121316');
Outpost.hide('chat');
Outpost.hide('blog');
Outpost.hide('spotlights');
Outpost.toast('Focus Mode active — good luck!', { duration: 2500 });
`,
  },
  {
    id: 'postgame-reminder',
    title: 'Post-Game Review Reminder & Chime',
    category: 'training',
    description: 'Plays a gentle chime and reminds you to check your biggest turning point after every game.',
    code: `// Post-Game Review Reminder (Fair-Play Safe: only runs after games finish)
Outpost.onGameFinished((game) => {
  Outpost.playTone('chime');
  Outpost.toast('Game finished! Ask yourself: what was the key turning point?', { duration: 5000 });
});
`,
  },
  {
    id: 'checklist-banner',
    title: 'Pre-Move Mental Checklist Banner',
    category: 'training',
    description: 'Pins a dismissible reminder bar at the top of Lichess with a quick keyboard shortcut.',
    code: `// Mental Checklist Banner
Outpost.showBanner('Checklist: Checks · Captures · Threats · King Safety', {
  position: 'bottom',
  color: '#2c3d22',
});

Outpost.onShortcut('Alt+C', () => {
  Outpost.toast('Remember: scan all Checks, Captures, and Threats!');
});
`,
  },
  {
    id: 'quick-note-button',
    title: 'Quick Post-Game Takeaway Button',
    category: 'utility',
    description: 'Adds a button after finished games to jot down a 1-sentence lesson saved locally.',
    code: `// Quick Post-Game Takeaway Button
Outpost.addPostGameButton('Save Takeaway', async (game) => {
  const prev = Outpost.load('lastNote', '');
  const note = await Outpost.prompt('Game Takeaway', 'What did you learn from game ' + game.id + '?', prev);
  if (note) {
    Outpost.save('lastNote', note);
    Outpost.toast('Saved takeaway: ' + note, { duration: 4000 });
  }
});
`,
  },
  {
    id: 'low-time-alert',
    title: 'Low-Time Audio & Border Alert',
    category: 'utility',
    description: 'Plays an alert tone and flashes a subtle red board glow when your clock drops under 15 seconds in a live game.',
    code: `// Low-Time QoL Alert (runs live in-game!)
Outpost.onLowTime(15, ({ secondsLeft }) => {
  Outpost.playTone('alert');
  Outpost.setBoardStyle({ border: '3px solid #ca3431', shadow: '0 0 22px rgba(202,52,49,0.55)' });
  Outpost.toast('Low time: ' + secondsLeft + 's left!', { color: '#ca3431', duration: 2500 });
});
`,
  },
  {
    id: 'auto-zen-live',
    title: 'Auto-Zen During Live Games',
    category: 'theme',
    description: 'Automatically hides chat & ratings when a live game starts, and adds an in-game button to toggle.',
    code: `// Auto-Zen During Live Games
Outpost.onGameStart((game) => {
  Outpost.zenMode({ hideChat: true, hideRatings: true, dimSidebar: true });
  Outpost.toast('Live game started — Zen Mode active!', { duration: 2000 });
});
`,
  },
  {
    id: 'custom-review-coach',
    title: 'Customize Built-in Game Review Coach',
    category: 'analysis',
    description: 'Modifies the built-in Game Review Coach notes, adds custom board arrows, and displays a custom checklist card.',
    code: `// Customize Built-in Game Review (works on Linux, Windows & Android!)
Outpost.modifyReview({
  modifyCoachNote: (ctx) => {
    if (ctx.classification === 'blunder') {
      return {
        explanation: ctx.explanation + ' (Personal reminder: always check forcing checks & captures first!)',
      };
    }
  },
  addPanelSection: (ctx) => ({
    title: 'My Review Checklist',
    lines: [
      'Move: ' + ctx.moveNumber + (ctx.color === 'w' ? '.' : '...') + ' ' + ctx.san,
      'Best was: ' + ctx.bestMoveSan + ' (' + ctx.evalText + ')',
    ],
  }),
});
`,
  },
  {
    id: 'custom-sound-pack',
    title: 'Custom Sound Pack Override (Retro / Meme SFX)',
    category: 'theme',
    description: 'Replaces chess move, capture, checkmate, and blunder sounds using built-in synth presets or custom audio URLs.',
    code: `// Custom Sound Pack Plugin (auto-cleaned when disabled)
Outpost.setSoundPack({
  move: { synth: 'thud_move' },
  capture: { synth: 'anime_capture' },
  brilliant: { synth: 'retro_brilliant' },
  blunder: { synth: 'anime_blunder' },
});
Outpost.toast('Custom Sound Pack plugin active!', { duration: 2200 });
`,
  },
];
