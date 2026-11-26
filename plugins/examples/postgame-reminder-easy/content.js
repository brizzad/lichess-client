// Post-Game Chime & Reminder — built with the optional Easy Scripting API (LC.*)
// Fair-Play Safe: LC.onGameFinished never triggers during live ongoing games.

LC.onGameFinished((game) => {
  if (game.isJustFinished) {
    LC.playTone('chime');
    LC.toast('Game finished! Before queuing again, ask: what was the key turning point?', {
      duration: 5000,
    });
  }
});
