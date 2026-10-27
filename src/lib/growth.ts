// Growth kit: invite links, weekly challenge, share captions, analytics events.
import { track as vtrack } from '@vercel/analytics';
import { supabase } from '@/lib/supabase';

export const SITE = 'https://ozonecashquest.io';
export const inviteLink = (userId?: string | null) => (userId ? `${SITE}/?ref=${userId}` : SITE);
export const inviteCode = (userId?: string | null) => (userId ? userId.replace(/-/g, '').slice(0, 6).toUpperCase() : '');

let uid: string | null | undefined;
export async function myUserId(): Promise<string | null> {
  if (uid !== undefined) return uid;
  try { const { data } = await supabase.auth.getSession(); uid = data.session?.user.id ?? null; } catch { uid = null; }
  return uid;
}
supabase.auth.onAuthStateChange((_e, s) => { uid = s?.user.id ?? null; });

export type Challenge = { tag: string; title: string; prompt: string };
const CHALLENGES: Challenge[] = [
  { tag: 'BuddySingsMyName', title: 'Make your buddy sing your name', prompt: 'Record your buddy singing, then say your name so it repeats it!' },
  { tag: 'FunniestPottyFail', title: 'Funniest potty time', prompt: 'Record the silliest potty moment you can.' },
  { tag: 'MyPetIsABuddy', title: 'Turn your pet into a buddy', prompt: 'Use Your photo with your pet and make it talk.' },
  { tag: 'DizzyBuddy', title: 'Dizzy buddy challenge', prompt: 'Make your buddy see stars, then give it a bubble shower.' },
  { tag: 'LabExplosion', title: 'Biggest lab reaction', prompt: 'Mix tubes in the lab and record the wildest reaction.' },
  { tag: 'BoatRideKaraoke', title: 'Boat ride karaoke', prompt: 'Take your buddy on the boat and sing along.' },
  { tag: 'DressUpGlowUp', title: 'Dress-up glow up', prompt: 'Show a before and after of your buddy in its best outfit.' },
  { tag: 'PrankCall', title: 'Buddy phone call', prompt: 'Call your buddy and ask the funniest question you can think of.' },
];
const weekIndex = (d = new Date()) => Math.floor((d.getTime() / 86400000 + 3) / 7); // weeks since epoch, Monday start
export const weeklyChallenge = (): Challenge => CHALLENGES[weekIndex() % CHALLENGES.length];
export const HASHTAGS = (c = weeklyChallenge()) => `#TalkingOzone #OzoneBuddy #${c.tag}`;

export function track(event: string, data?: Record<string, string | number | boolean>) { try { vtrack(event, data); } catch { /* ignore */ } }
