// Plain-language help for location problems, tuned to the player's device.
export type GeoErrCode = 0 | 1 | 2 | 3; // 0 = unknown/none, 1 = permission denied, 2 = unavailable, 3 = timeout

function platform(): 'ios' | 'android' | 'other' {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

export function locationHelp(code: GeoErrCode): string {
  if (code === 1) {
    const p = platform();
    const chrome = /CriOS|Chrome/i.test(navigator.userAgent || '');
    if (p === 'ios') {
      return chrome
        ? 'Location is blocked for Chrome. Open iPhone Settings → Chrome → Location → While Using the App. Then come back and tap Try again.'
        : 'Location is blocked for this site. Tap "aA" in Safari’s address bar → Website Settings → Location → Allow. Also check iPhone Settings → Privacy & Security → Location Services → Safari Websites → While Using. Then tap Try again.';
    }
    if (p === 'android') {
      return 'Location is blocked for this site. Tap the icon left of the web address → Permissions → Location → Allow, and make sure phone Location is on in quick settings. Then tap Try again.';
    }
    return 'Location is blocked for this site. Click the icon left of the web address, set Location to Allow, then tap Try again.';
  }
  if (code === 2 || code === 3) {
    return 'We couldn’t get a GPS signal. Make sure your phone’s Location is turned on, step near a window or outside, then tap Try again.';
  }
  return 'Turn on location for this site, then tap Try again.';
}

/** One-shot position: tries high accuracy first, then falls back to a faster low-accuracy fix on timeout/unavailable. */
export function getPositionWithFallback(
  onOk: (c: GeolocationCoordinates) => void,
  onFail: (code: GeoErrCode) => void,
) {
  if (!navigator.geolocation) { onFail(2); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => onOk(p.coords),
    (err) => {
      if (err.code === 1) { onFail(1); return; }
      navigator.geolocation.getCurrentPosition(
        (p) => onOk(p.coords),
        (e2) => onFail((e2.code as GeoErrCode) || 3),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 },
      );
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
  );
}
