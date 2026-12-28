// Grow With Me color themes. Saved on this phone only; applies to Grow screens only.
export type GrowThemeId = 'night' | 'sunrise' | 'ocean' | 'candy' | 'forest' | 'redgold';
export const GROW_THEMES: { id: GrowThemeId; label: string; swatch: string }[] = [
  { id: 'night', label: 'Ozone Night', swatch: 'linear-gradient(135deg,#1d0f3d,#7cf08a)' },
  { id: 'sunrise', label: 'Sunrise', swatch: 'linear-gradient(135deg,#a8452a,#ffe16b)' },
  { id: 'ocean', label: 'Ocean', swatch: 'linear-gradient(135deg,#06344d,#5fe0ff)' },
  { id: 'candy', label: 'Candy Pop', swatch: 'linear-gradient(135deg,#a3237a,#ff8ad8)' },
  { id: 'forest', label: 'Forest', swatch: 'linear-gradient(135deg,#0f2a17,#a6f58a)' },
  { id: 'redgold', label: 'Red & Gold', swatch: 'linear-gradient(135deg,#7a0e16,#ffcf4d)' },
];
const KEY = 'ozone_grow_theme';
export function getGrowTheme(): GrowThemeId {
  try { const v = localStorage.getItem(KEY) as GrowThemeId | null; if (v && GROW_THEMES.some((t) => t.id === v)) return v; } catch { /* ignore */ }
  return 'night';
}
export function saveGrowTheme(id: GrowThemeId) { try { localStorage.setItem(KEY, id); } catch { /* ignore */ } }
