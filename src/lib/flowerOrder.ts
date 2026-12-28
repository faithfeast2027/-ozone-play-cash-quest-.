// "Send the real one" for fully bloomed flowers in Grow With Me. Local florist only for now.
// No sparks, rewards or streak credit for tapping it or buying flowers. Shows a commission note.
// OFF until partner links are added. No payments happen in the app: the button only opens the
// florist's own site in a new tab with ?ref=ozone-grow.
import type { Kind } from '@/lib/grow';

/** OFF SWITCH. Keep false until real partner links are filled in below. */
export const FLOWER_ORDER_PUBLIC = false;

export const FLOWER_CONFIG: {
  localFlorist: { name: string; url: string; zipCodes: string[] };
  nationalUrl: string;
} = {
  localFlorist: { name: '', url: '', zipCodes: [] },
  nationalUrl: '',
};

/** Flower kinds only. Never weed, trees, pets or family. Add new flower kinds here. */
export const FLOWER_KINDS: Kind[] = ['sunflower'];
/** Growth day when a flower counts as in full bloom. */
export const FULL_BLOOM_AT = 365;

function lastZip(): string | null { try { const z = localStorage.getItem('ozone_last_zip'); return z && /^\d{5}$/.test(z) ? z : null; } catch { return null; } }
function withRef(url: string) { try { const u = new URL(url); u.searchParams.set('ref', 'ozone-grow'); return u.toString(); } catch { return null; } }

/** Where the button goes, or null when it should stay hidden. */
export function flowerOrderLink(kind: Kind, growthDays: number, publicFlag = FLOWER_ORDER_PUBLIC): { url: string; label: string } | null {
  if (!publicFlag || !FLOWER_KINDS.includes(kind) || growthDays < FULL_BLOOM_AT) return null;
  const { localFlorist, nationalUrl } = FLOWER_CONFIG;
  const zip = lastZip();
  if (zip && localFlorist.url && localFlorist.zipCodes.includes(zip)) { const u = withRef(localFlorist.url); if (u) return { url: u, label: localFlorist.name || 'a local florist' }; }
  void nationalUrl; // national partner waits (Odane, Dec 28): no fallback, hide the button outside local ZIPs
  return null;
}
