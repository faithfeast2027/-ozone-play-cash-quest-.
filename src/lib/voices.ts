// Clear, natural buddy voices. Picks the best-sounding installed English voice of the right
// gender for each buddy (guys get guy voices, gyals get girl voices) and keeps pitch near
// normal so they sound like people instead of robots.
import { getVoiceVolume } from '@/lib/sfx';

export type Gender = 'm' | 'f';
export const BUDDY_GENDER: Record<string, Gender> = { ozone: 'm', volt: 'm', ember: 'f', nova: 'f' };
// small, natural tweaks only; big pitch shifts are what made them sound robotic
const TUNE: Record<string, { pitch: number; rate: number; slot: number }> = {
  ozone: { pitch: 0.95, rate: 0.98, slot: 0 },
  volt: { pitch: 1.06, rate: 1.08, slot: 1 },
  ember: { pitch: 1.0, rate: 1.0, slot: 0 },
  nova: { pitch: 1.08, rate: 0.96, slot: 1 },
};

const FEMALE = /samantha|ava|allison|susan|zoe|karen|moira|tessa|victoria|serena|fiona|kate|stephanie|nicky|joelle|evelyn|zira|jenny|aria|michelle|sonia|libby|emily|natasha|clara|catherine|female|woman|girl|salli|joanna|kendra|kimberly|ivy|ruth|neerja|google us english/i;
const MALE = /daniel|alex\b|aaron|arthur|gordon|rishi|tom\b|evan|nathan|oliver|david|mark|guy|christopher|eric|ryan|thomas|matthew|james|william|brian|liam|lee\b|\bmale\b|\bman\b|joey|justin|stephen|google uk english male/i;
// novelty / old formant voices that sound robotic
const ROBOTIC = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|kathy|fred|princess|grandma|grandpa|eddy|flo\b|reed|rocko|sandy|shelley|espeak/i;

let cache: SpeechSynthesisVoice[] = [];
function voices() {
  try { const v = window.speechSynthesis?.getVoices() ?? []; if (v.length) cache = v; } catch { /* ignore */ }
  return cache;
}
if (typeof window !== 'undefined' && window.speechSynthesis) {
  voices();
  try { window.speechSynthesis.addEventListener('voiceschanged', () => voices()); } catch { /* old Safari */ }
}

const score = (v: SpeechSynthesisVoice) =>
  (/premium|enhanced|natural|neural|online/i.test(v.name) ? 100 : 0) +
  (/^en[-_]us/i.test(v.lang) ? 12 : /^en/i.test(v.lang) ? 6 : 0) +
  (/google/i.test(v.name) ? 8 : 0) + (v.localService ? 2 : 0);

/** Best voices for a gender, best first. */
export function voicesFor(g: Gender) {
  const en = voices().filter((v) => /^en/i.test(v.lang) && !ROBOTIC.test(v.name));
  const re = g === 'f' ? FEMALE : MALE;
  const other = g === 'f' ? MALE : FEMALE;
  const match = en.filter((v) => re.test(v.name) && !(g === 'f' && /male/i.test(v.name) && !/female/i.test(v.name)));
  const list = match.length ? match : en.filter((v) => !other.test(v.name));
  return list.sort((a, b) => score(b) - score(a));
}

export function voiceFor(buddy: string) {
  const g = BUDDY_GENDER[buddy] ?? 'm';
  const list = voicesFor(g);
  const slot = TUNE[buddy]?.slot ?? 0;
  return { voice: list[slot] ?? list[0] ?? null, gender: g, sameVoice: !list[slot] };
}

/** Speak a line as a buddy in a clear, natural voice. */
export function speakAs(buddy: string, text: string, opts: { onEnd?: () => void; onStart?: () => void; interrupt?: boolean } = {}) {
  try {
    const synth = window.speechSynthesis; if (!synth) { opts.onEnd?.(); return; }
    if (opts.interrupt !== false) synth.cancel();
    const clean = text.replace(/[^\p{L}\p{N}\s.,!?'-]/gu, '').replace(/\s+/g, ' ').trim();
    if (!clean) { opts.onEnd?.(); return; }
    const u = new SpeechSynthesisUtterance(clean);
    const { voice, gender, sameVoice } = voiceFor(buddy);
    const t = TUNE[buddy] ?? { pitch: 1, rate: 1, slot: 0 };
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-US';
    // with no gendered voice installed, nudge pitch gently toward the right range
    let pitch = t.pitch;
    if (!voice) pitch = gender === 'f' ? 1.2 : 0.85;
    else if (sameVoice) pitch = t.pitch * (gender === 'f' ? 1.04 : 0.96);
    u.pitch = pitch; u.rate = t.rate; u.volume = Math.min(1, getVoiceVolume());
    u.onend = () => opts.onEnd?.(); u.onerror = () => opts.onEnd?.(); u.onstart = () => opts.onStart?.();
    synth.speak(u);
  } catch { opts.onEnd?.(); }
}
export const stopSpeaking = () => { try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } };
