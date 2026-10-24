import { useEffect, useMemo, useState } from 'react';
import { useA11y } from '@/lib/a11y';

// Dynamic weather + real-time lighting for the AR view. Reads live conditions for the player's
// GPS fix from Open-Meteo (free, no key) and tints the scene by local time of day.

export type Weather = { code: number; isDay: boolean; tempF: number; kind: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm' };
const kindOf = (c: number): Weather['kind'] =>
  c >= 95 ? 'storm' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : (c >= 51 && c <= 67) || (c >= 80 && c <= 82) ? 'rain' : c === 45 || c === 48 ? 'fog' : c >= 2 ? 'cloud' : 'clear';
export const WEATHER_LABEL: Record<Weather['kind'], string> = { clear: 'Clear', cloud: 'Cloudy', fog: 'Foggy', rain: 'Rain', snow: 'Snow', storm: 'Storm' };
const ICON: Record<Weather['kind'], string> = { clear: '☀️', cloud: '⛅', fog: '🌫️', rain: '🌧️', snow: '❄️', storm: '⛈️' };

export function useWeather(lat?: number, lng?: number) {
  const [w, setW] = useState<Weather | null>(null);
  const key = lat != null && lng != null ? `${lat.toFixed(2)},${lng.toFixed(2)}` : '';
  useEffect(() => {
    if (!key) return;
    let dead = false;
    const [la, ln] = key.split(',');
    const load = () => fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${ln}&current=weather_code,is_day,temperature_2m&temperature_unit=fahrenheit`)
      .then((r) => r.json()).then((j) => { if (dead || !j?.current) return; const c = j.current; setW({ code: c.weather_code, isDay: !!c.is_day, tempF: Math.round(c.temperature_2m), kind: kindOf(c.weather_code) }); })
      .catch(() => {});
    load();
    const t = window.setInterval(load, 10 * 60 * 1000);
    return () => { dead = true; window.clearInterval(t); };
  }, [key]);
  return w;
}

/** Time-of-day phase from the local clock. */
function phase(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 5.5 || h >= 20.5) return 'night';
  if (h < 7.5) return 'dawn';
  if (h >= 18) return 'dusk';
  return 'day';
}

export default function ARWeather({ weather }: { weather: Weather | null }) {
  const a11y = useA11y();
  const [ph, setPh] = useState(phase());
  useEffect(() => { const t = window.setInterval(() => setPh(phase()), 60000); return () => window.clearInterval(t); }, []);
  const light = weather && !weather.isDay && ph === 'day' ? 'dusk' : ph;
  const kind = weather?.kind ?? 'clear';
  const particles = !a11y.batterySaver && !a11y.reduceMotion && (kind === 'rain' || kind === 'storm' || kind === 'snow');
  const drops = useMemo(() => Array.from({ length: kind === 'snow' ? 40 : 60 }, (_, i) => ({ l: (i * 37) % 100, d: (i * 0.137) % 1.6, s: 0.6 + ((i * 7) % 10) / 14 })), [kind]);
  return (
    <>
      <div className={`arw-light arw-${light} arw-k-${kind}`} aria-hidden />
      {particles && (
        <div className={`arw-fx arw-fx-${kind === 'snow' ? 'snow' : 'rain'}`} aria-hidden>
          {drops.map((p, i) => <i key={i} style={{ left: `${p.l}%`, animationDelay: `${-p.d}s`, animationDuration: `${(kind === 'snow' ? 5 : 0.7) * p.s}s` }} />)}
        </div>
      )}
      {kind === 'storm' && !a11y.reduceMotion && !a11y.batterySaver && <div className="arw-flash" aria-hidden />}
      {weather && <span className="ar-chip arw-chip" aria-label={`${WEATHER_LABEL[kind]}, ${weather.tempF} degrees`}>{ICON[kind]} {weather.tempF}°F</span>}
    </>
  );
}
