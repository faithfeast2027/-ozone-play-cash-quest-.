// Accessibility + performance settings. Stored on-device, applied as classes on <html>.
import { useSyncExternalStore } from 'react';

export type A11y = { reduceMotion: boolean; largeText: boolean; highContrast: boolean; batterySaver: boolean; haptics: boolean };
const KEY = 'ozone_a11y_v1';
const DEFAULTS: A11y = { reduceMotion: false, largeText: false, highContrast: false, batterySaver: false, haptics: true };

let state: A11y = (() => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULTS; } })();
const listeners = new Set<() => void>();

function apply() {
  if (typeof document === 'undefined') return;
  const c = document.documentElement.classList;
  c.toggle('a11y-reduce', state.reduceMotion || state.batterySaver);
  c.toggle('a11y-large', state.largeText);
  c.toggle('a11y-contrast', state.highContrast);
  c.toggle('perf-saver', state.batterySaver);
}
apply();

export const getA11y = () => state;
export function setA11y(patch: Partial<A11y>) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
  apply(); listeners.forEach((l) => l());
}
export function useA11y() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}
/** True when the player asked for less motion (in-app or OS) or turned on battery saver. */
export const wantsLessMotion = () => state.reduceMotion || state.batterySaver;
