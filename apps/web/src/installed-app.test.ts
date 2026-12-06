import { describe, expect, it } from 'vitest';
import { INSTALLED_VIEWPORT, isInstalledApp, lockZoomInInstalledApp } from './installed-app';

const win = (modes: string[], standalone?: boolean) =>
  ({
    matchMedia: (q: string) => ({ matches: modes.some((m) => q.includes(m)) }),
    navigator: { standalone },
  }) as any;

function fakeDocument() {
  const classes = new Set<string>();
  const listeners: Record<string, { passive?: boolean }> = {};
  let viewport = 'width=device-width, initial-scale=1.0';
  return {
    classes,
    listeners,
    viewport: () => viewport,
    doc: {
      documentElement: { classList: { add: (c: string) => classes.add(c) } },
      querySelector: () => ({ setAttribute: (_: string, v: string) => (viewport = v) }),
      addEventListener: (type: string, _fn: unknown, opts: { passive?: boolean }) => (listeners[type] = opts),
    } as any,
  };
}

describe('installed app zoom', () => {
  it('recognises the installed app on Android and iPhone, not a browser tab', () => {
    expect(isInstalledApp(win(['standalone']))).toBe(true);
    expect(isInstalledApp(win([], true))).toBe(true);
    expect(isInstalledApp(win([]))).toBe(false);
  });

  it('turns zoom off only inside the installed app', () => {
    const app = fakeDocument();
    expect(lockZoomInInstalledApp(win(['standalone']), app.doc)).toBe(true);
    expect(app.viewport()).toBe(INSTALLED_VIEWPORT);
    expect(app.viewport()).toContain('user-scalable=no');
    expect(app.classes.has('installed-app')).toBe(true);
    // Gesture handlers must be able to cancel the pinch.
    expect(app.listeners.gesturestart?.passive).toBe(false);
    expect(app.listeners.touchmove?.passive).toBe(false);

    const tab = fakeDocument();
    expect(lockZoomInInstalledApp(win([]), tab.doc)).toBe(false);
    expect(tab.viewport()).not.toContain('user-scalable=no');
    expect(tab.classes.size).toBe(0);
  });
});
