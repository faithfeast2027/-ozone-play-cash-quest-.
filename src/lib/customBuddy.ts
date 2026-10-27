// ---------- custom photo buddy (5th character) ----------
// The photo stays on this device only (localStorage), never uploaded or cloud-synced.
export const CUSTOM_KEY = 'ozone_talk_custom_v1';
export type Custom = { img: string; name: string; gender: 'm' | 'f' };
export const loadCustom = (): Custom | null => { try { const c = JSON.parse(localStorage.getItem(CUSTOM_KEY) || 'null'); if (c?.img) return c; } catch { /* ignore */ } return null; };
export const saveCustom = (c: Custom | null) => { try { if (c) { localStorage.setItem(CUSTOM_KEY, JSON.stringify(c)); notifyCustom(); } else localStorage.removeItem(CUSTOM_KEY); notifyCustom(); } catch { /* storage full */ } };
export function photoToSticker(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const im = new Image();
    im.onload = () => {
      try {
        const max = 640, sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        const w = Math.round(im.naturalWidth * sc), h = Math.round(im.naturalHeight * sc);
        const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d')!;
        x.drawImage(im, 0, 0, w, h);
        // Already a cut-out (transparent corners)? Keep it. Otherwise make an oval sticker with a white rim.
        const corner = x.getImageData(0, 0, 1, 1).data[3] + x.getImageData(w - 1, h - 1, 1, 1).data[3];
        if (corner > 400) {
          const o = document.createElement('canvas'); o.width = w; o.height = h; const y = o.getContext('2d')!;
          const rim = Math.max(6, Math.round(Math.min(w, h) * 0.03));
          y.beginPath(); y.ellipse(w / 2, h / 2, w / 2 - 1, h / 2 - 1, 0, 0, Math.PI * 2); y.fillStyle = '#fff'; y.fill();
          y.save(); y.beginPath(); y.ellipse(w / 2, h / 2, w / 2 - rim, h / 2 - rim, 0, 0, Math.PI * 2); y.clip(); y.drawImage(c, 0, 0); y.restore();
          res(o.toDataURL('image/png'));
        } else res(c.toDataURL('image/png'));
      } catch (e) { rej(e); } finally { URL.revokeObjectURL(url); }
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('bad image')); };
    im.src = url;
  });
}

export const CUSTOM_EVENT = 'ozone-custom-buddy';
export const notifyCustom = () => { try { window.dispatchEvent(new Event(CUSTOM_EVENT)); } catch { /* ignore */ } };
