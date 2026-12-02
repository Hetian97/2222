// Mobile soft-keyboard viewport bridge.
// Keeps the chat screen inside the visible viewport when an IME/soft keyboard opens.
(function () {
  'use strict';

  const root = document.documentElement;
  let frame = 0;

  function updateViewport() {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    if (!Number.isFinite(height) || height <= 0) return;

    const offsetTop = vv ? (vv.offsetTop || 0) : 0;
    const keyboardHeight = Math.max(0, window.innerHeight - height - offsetTop);

    root.style.setProperty('--visual-viewport-height', `${Math.round(height)}px`);
    root.style.setProperty('--visual-viewport-offset-top', `${Math.round(offsetTop)}px`);
    root.style.setProperty('--keyboard-height', `${Math.round(keyboardHeight)}px`);
    root.classList.toggle('keyboard-open', keyboardHeight > 80);
  }

  function scheduleUpdate() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      updateViewport();
    });
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleUpdate);
    window.visualViewport.addEventListener('scroll', scheduleUpdate);
  }
  window.addEventListener('resize', scheduleUpdate);
  window.addEventListener('orientationchange', scheduleUpdate);
  document.addEventListener('focusin', scheduleUpdate);
  document.addEventListener('focusout', scheduleUpdate);

  updateViewport();
})();
