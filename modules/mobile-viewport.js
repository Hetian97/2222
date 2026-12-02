// Mobile soft-keyboard viewport bridge.
// Keeps the chat screen inside the visible viewport when an IME/soft keyboard opens.
(function () {
  'use strict';

  const root = document.documentElement;
  let frame = 0;
  let resetTimer = 0;

  function resetPageScroll() {
    // Edge/Focus scroll restoration can leave the document shifted after the
    // IME closes. Put the root back at 0 so the next keyboard resize starts
    // from the same place as the first one.
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }

  function resetScrollSoon() {
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      if (!root.classList.contains('keyboard-open')) resetPageScroll();
    }, 120);
  }

  function updateViewport() {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    if (!Number.isFinite(height) || height <= 0) return;

    const offsetTop = vv ? (vv.offsetTop || 0) : 0;
    const keyboardHeight = Math.max(0, window.innerHeight - height - offsetTop);

    root.style.setProperty('--visual-viewport-height', `${Math.round(height)}px`);
    root.style.setProperty('--visual-viewport-offset-top', `${Math.round(offsetTop)}px`);
    root.style.setProperty('--keyboard-height', `${Math.round(keyboardHeight)}px`);
    const wasOpen = root.classList.contains('keyboard-open');
    const isOpen = keyboardHeight > 80;
    root.classList.toggle('keyboard-open', isOpen);
    if (wasOpen && !isOpen) resetScrollSoon();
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
  document.addEventListener('focusout', () => {
    scheduleUpdate();
    resetScrollSoon();
  });

  updateViewport();
})();
