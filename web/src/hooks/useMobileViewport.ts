import { useEffect } from 'react';

/** iOS Safari resizes the visual viewport, not always the layout viewport, for the keyboard. */
export function useMobileViewport(mobile: boolean) {
  useEffect(() => {
    if (!mobile) return;
    const root = document.documentElement;
    const viewport = window.visualViewport;
    root.classList.add('damail-mobile');
    let frame = 0;
    const update = () => {
      // Keep native pinch zoom. Only use the visual viewport at normal zoom.
      if (viewport && Math.abs(viewport.scale - 1) < 0.02) {
        root.style.setProperty('--mobile-viewport-height', `${Math.round(viewport.height)}px`);
        root.classList.toggle('damail-keyboard', window.innerHeight - viewport.height > 120);
      } else {
        root.style.removeProperty('--mobile-viewport-height');
        root.classList.remove('damail-keyboard');
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    viewport?.addEventListener('resize', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', schedule);
      window.removeEventListener('resize', schedule);
      root.classList.remove('damail-mobile', 'damail-keyboard');
      root.style.removeProperty('--mobile-viewport-height');
    };
  }, [mobile]);
}
