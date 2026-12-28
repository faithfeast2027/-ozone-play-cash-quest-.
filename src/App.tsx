import { ForgotPassword, NewPassword } from './components/PasswordReset';
import { useEffect, useMemo, useRef, useState } from 'react';
import AdminLand from '@/components/AdminLand';
import { GoldenBountyAdmin, GoldenBountyBanner } from '@/components/GoldenBounty';
import { useBountyDeepLink } from '@/lib/goldenBounty';
import { getPositionWithFallback, locationHelp, type GeoErrCode } from './lib/geoHelp';
import {
  ArrowUpRight,
  Banknote,
  Bell,
  CheckCircle2,
  ChevronRight,
  Compass,
  Crosshair,
  Gem,
  Gift,
  Info,
  Loader2,
  MapPin,
  Plus,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Sun,
  Moon,
  Palette,
  Target,
  Trophy,
  Wallet as WalletIcon,
  X,
  Zap,
  Gamepad2,
  Users,
  Share2,
  Lock,
  Check,
  Footprints,
  Music2,
  Dribbble,
  Wine,
  Star,
  Coins,
  Bird,
  Heart,
  Settings as SettingsIcon,
  MessageCircle,
  Mic,
Headphones, Waves, Swords, Car, CarFront, Sprout, } from 'lucide-react';
import {
  creditSparks,
  ensureWallet,
  fetchProducts,
  fetchSubscription,
  fetchWallet,
  resolvePlayerId,
  setActivePlayerId,
  fetchWithdrawals,
  getOrCreatePlayerId,
  requestWithdrawal,
  startCheckout,
  startSubscriptionCheckout,
  type Product,
  type Subscription,
  type Wallet as WalletRow,
  type Withdrawal,
} from '@/lib/supabase';
import { supabase, openBillingPortal } from '@/lib/supabase';
import { startAmbient, stopAmbient } from '@/lib/ambient';
import SparkRunGame, { type Character } from '@/components/SparkRunGame';
import WalkEarn from '@/components/WalkEarn';
import OzoneHoops from '@/components/OzoneHoops';
import DrunkTeaDiamond from '@/components/DrunkTeaDiamond';
import NYCStarCrush from '@/components/NYCStarCrush';
import TempleMarioRun from '@/components/TempleMarioRun';
import FloppyAngryBird from '@/components/FloppyAngryBird';
import SplashRush, { SPLASH_RUSH_PUBLIC } from '@/components/SplashRush';
import StreetBrawl, { BRAWL_PUBLIC } from '@/components/StreetBrawl';
import SlingRider, { SLING_PUBLIC } from '@/components/SlingRider';
import OzoneHighway, { HIGHWAY_PUBLIC } from '@/components/OzoneHighway';
import GrowWithMe, { GROW_PUBLIC } from '@/components/GrowWithMe';
import FeaturedGamesCards from '@/components/FeaturedGames';
import OzoneOrb from '@/components/OzoneOrb';
import TalkingBuddy from '@/components/TalkingBuddy';
import { loadCustom, saveCustom, photoToSticker, CUSTOM_EVENT } from '@/lib/customBuddy';
import Landing from '@/components/Landing';
import InviteFriends from './components/InviteFriends';
import InstallPrompt from './components/InstallPrompt';
import FindFriends from '@/components/FindFriends';
import LiveMap from '@/components/LiveMap';
import RaidHost, { openRaidAdmin } from '@/components/BossRaid';
import BuddyBattles from '@/components/BuddyBattles';
import GhostRaces from '@/components/GhostRaces';
import { useBattleBadge } from '@/lib/buddyBattle';
import QuestExtras from '@/components/QuestExtras';
import NycoRadio from '@/components/NycoRadio';
import { openRadio } from '@/lib/soundtrack';
import { restoreCloudSave, startCloudSync } from '@/lib/cloudSave';
import { useProgress, setProgressUser, claimQuest, claimChest, claimLevelReward, dismissLevelUp, reportGameResult, isWalkQuest, levelReward, CHEST_REWARD, type QuestIcon, type QuestView } from '@/lib/progress';
import { LevelUpOverlay, ChestOverlay, LevelRing } from '@/components/Celebrations';
import { SfxToggle } from '@/components/GameShell';
import { sfx, haptic } from '@/lib/sfx';
import OzoneMascot from '@/components/OzoneMascot';
import OzoneChat, { type ChatTab } from '@/components/OzoneChat';
import { useCrewUnread } from '@/lib/crew';
import { PUSH_CATEGORIES, registerServiceWorker, sendBroadcast, type PushPrefs } from '@/lib/push';
import SettingsSheet, { type Theme } from '@/components/SettingsSheet';
import { mascotCheer } from '@/lib/mascot';
import SendSparks from '@/components/SendSparks';
import SparkGiftInbox from '@/components/SparkGiftInbox';
import { SPARK_GIFTS_PUBLIC } from '@/lib/sparkGifts';

type Tab = 'explore' | 'quests' | 'wallet';
const THEME_KEY = 'ozone_theme';
const THEME_ORDER: Theme[] = ['dark', 'white', 'red', 'pink'];
function loadTheme(): Theme { try { const t = localStorage.getItem(THEME_KEY) as Theme | null; return t && THEME_ORDER.includes(t) ? t : 'dark'; } catch { return 'dark'; } }

const CHARACTERS: Character[] = [
  { id: 'mascot', name: 'Ozone', image: '/assets/Gemini_Generated_Image__(1).jpg', cost: 0, perk: 'Balanced runner', speed: 1 },
  { id: 'volt', name: 'Volt', image: '/assets/char_volt.jpg', cost: 800, perk: '+15% run speed', speed: 1.15 },
  { id: 'ember', name: 'Ember', image: '/assets/char_ember.jpg', cost: 1400, perk: '+25% run speed', speed: 1.25 },
  { id: 'nova', name: 'Nova', image: '/assets/char_nova.jpg', cost: 2200, perk: '+35% run speed', speed: 1.35 },
];

// The player's own photo as a runner. Free with balanced speed (no paid perk), stored on this device only.
const photoCharacter = (): Character | null => { const c = loadCustom(); return c ? { id: 'photo', name: c.name || 'My Buddy', image: c.img, cost: 0, perk: 'Your photo · balanced', speed: 1 } : null; };
const OWNED_KEY = 'ozone_owned_characters';
const REF_KEY = 'ozone_ref';
(() => { try { const r = new URLSearchParams(window.location.search).get('ref'); if (r && /^[0-9a-f-]{36}$/i.test(r)) localStorage.setItem(REF_KEY, r); } catch { /* ignore */ } })();
type Point = { id: number; x: number; y: number; label: string; venue: string; category: 'Cafe' | 'Market' | 'Restaurant' | 'Shop'; address: string; reward: number; tone: 'mint' | 'coral' | 'gold' };

const points: Point[] = [
  { id: 1, x: 22, y: 28, label: 'Morning Signal', venue: 'Juniper Coffee Co.', category: 'Cafe', address: '18 Oak Street', reward: 45, tone: 'mint' },
  { id: 2, x: 67, y: 22, label: 'Fresh Drop', venue: 'Northside Market', category: 'Market', address: '204 Harbor Avenue', reward: 80, tone: 'coral' },
  { id: 3, x: 78, y: 58, label: 'Rare Find', venue: 'The Lantern Room', category: 'Restaurant', address: '7 Franklin Row', reward: 120, tone: 'gold' },
  { id: 4, x: 35, y: 70, label: 'Street Relay', venue: 'Common Ground', category: 'Shop', address: '91 Mercer Lane', reward: 60, tone: 'mint' },
  { id: 5, x: 52, y: 43, label: 'Chef Select', venue: 'Marlow Kitchen', category: 'Restaurant', address: '42 Union Square', reward: 150, tone: 'coral' },
];

// Fallback map center when location is denied, unavailable, or times out: Times Square, NYC.
const FALLBACK_LOCATION = { latitude: 40.758, longitude: -73.9855 };

type AppNotification = { id: string; title: string; body: string };
const NOTIFICATIONS: AppNotification[] = [
  { id: 'welcome-v1', title: 'Welcome to Ozone Play', body: 'Your field is live. Collect a nearby drop to earn your first sparks.' },
  { id: 'drops-live-v1', title: '5 drops are live near you', body: 'Open the live map to see cafes, markets, and rare drops nearby.' },
  { id: 'daily-quests-v1', title: 'Daily quests are ready', body: 'Finish all 4 daily quests for bonus sparks.' },
  { id: 'walk-quests-v1', title: 'New: Walk With Me quests', body: 'Every day now has a real-world quest. Walk with your AR buddy to clear it and level them up.' },
];
const READ_NOTIFICATIONS_KEY = 'ozone_read_notifications';

type SessionUser = { email?: string; user_metadata?: Record<string, unknown> };
function getUsername(user?: SessionUser | null): string {
  const meta = user?.user_metadata ?? {};
  const name = [meta.username, meta.user_name, meta.display_name, meta.full_name, meta.name].find((v) => typeof v === 'string' && v.trim());
  return typeof name === 'string' ? name.trim() : '';
}

const QUEST_ICONS: Record<QuestIcon, typeof Zap> = { zap: Zap, coins: Coins, bird: Bird, star: Star, shell: Dribbble, map: Crosshair, compass: Compass, flame: Target, footprints: Footprints, sparkle: Sparkles, music: Music2 };

function msUntilMidnight() { const n = new Date(); const m = new Date(n); m.setHours(24, 0, 0, 0); return m.getTime() - n.getTime(); }
function fmtReset(ms: number) { const h = Math.floor(ms / 3600000); const m = Math.floor((ms % 3600000) / 60000); return h > 0 ? `${h}h ${m}m` : `${m}m`; }

// Password-reset links: Supabase strips the #type=recovery hash on load, so also
// look for our own ?reset=1 marker and remember it for this tab until the new
// password is saved. Read at module load, before supabase-js clears the URL.
const RESET_FLAG = 'ozone-reset-pending';
function detectRecoveryLink(): boolean {
  if (typeof window === 'undefined') return false;
  const hit = /type=recovery/.test(window.location.hash) || new URLSearchParams(window.location.search).get('reset') === '1';
  try {
    if (hit) sessionStorage.setItem(RESET_FLAG, '1');
    return hit || sessionStorage.getItem(RESET_FLAG) === '1';
  } catch { return hit; }
}
// An expired or already-used email link comes back as #error=access_denied&error_code=otp_expired
// (with or without ?reset=1). Treat any such link error as a link problem, never the landing page.
const RESET_LINK_ERROR_AT_LOAD = typeof window !== 'undefined' && /(^|[#&?])error_code=|(^|[#&?])error=access_denied/.test(window.location.hash + window.location.search);
const RECOVERY_AT_LOAD = detectRecoveryLink() || RESET_LINK_ERROR_AT_LOAD;
function clearRecoveryFlag() {
  try { sessionStorage.removeItem(RESET_FLAG); } catch { /* ignore */ }
  if (typeof window !== 'undefined') window.history.replaceState(null, '', '/');
}

function App() {
  const [session, setSession] = useState<Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session']>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [recovering, setRecovering] = useState(RECOVERY_AT_LOAD);
  const [resetLinkError, setResetLinkError] = useState(RESET_LINK_ERROR_AT_LOAD);
  const [showAuth, setShowAuth] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('explore');
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [selectedPoint, setSelectedPoint] = useState<Point | null>(null);
  const [showGame, setShowGame] = useState(false);
  const [showMancala, setShowMancala] = useState(false);
  const [showDrunk, setShowDrunk] = useState(false);
  const [showNYC, setShowNYC] = useState(false);
  const [showTemple, setShowTemple] = useState(false);
  const [showFloppy, setShowFloppy] = useState(false);
  const [showSplash, setShowSplash] = useState(false);
  const [showBrawl, setShowBrawl] = useState(false);
  const [showSling, setShowSling] = useState(false);
  const [showHighway, setShowHighway] = useState(false);
  const [showGrow, setShowGrow] = useState(() => typeof window !== 'undefined' && /[?&]grow=1/.test(window.location.search));
  const [showTalk, setShowTalk] = useState(false);
  const [showWalk, setShowWalk] = useState(false);
  const [showBattles, setShowBattles] = useState(() => typeof window !== 'undefined' && /[?&]battle=1/.test(window.location.search));
  const [showGhosts, setShowGhosts] = useState(() => typeof window !== 'undefined' && /[?&]ghosts=1/.test(window.location.search));
  const [showCharacters, setShowCharacters] = useState(false);
  const [ownedCharacters, setOwnedCharacters] = useState<string[]>(() => {
    const stored = localStorage.getItem(OWNED_KEY);
    return stored ? JSON.parse(stored) : ['mascot'];
  });
  const [activeCharacter, setActiveCharacter] = useState<Character>(CHARACTERS[0]);
  const [photoChar, setPhotoChar] = useState<Character | null>(photoCharacter);
  const photoInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = () => { const pc = photoCharacter(); setPhotoChar(pc); setActiveCharacter((a) => (a.id === 'photo' ? (pc ?? CHARACTERS[0]) : a)); };
    window.addEventListener(CUSTOM_EVENT, on); return () => window.removeEventListener(CUSTOM_EVENT, on);
  }, []);
  const pickRunnerPhoto = async (f?: File) => {
    if (!f) return;
    try { const img = await photoToSticker(f); const old = loadCustom(); saveCustom({ img, name: old?.name || 'My Buddy', gender: old?.gender || 'm' }); const pc = photoCharacter(); setPhotoChar(pc); if (pc) setActiveCharacter(pc); }
    catch { setCharacterError("Couldn't use that picture. Try another one."); }
  };
  const [characterError, setCharacterError] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [theme, setThemeState] = useState<Theme>(loadTheme);
  const setTheme = (t: Theme) => { setThemeState(t); try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ } };
  const [showSettings, setShowSettings] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [chatTab, setChatTab] = useState<ChatTab>(() => { try { return new URLSearchParams(window.location.search).get('chat') === 'crew' ? 'crew' : 'ai'; } catch { return 'ai'; } });
  const openChat = (tab?: ChatTab) => { if (tab) setChatTab(tab); setShowChat(true); setShowMenu(false); setShowNotifications(false); };
  const [pushForm, setPushForm] = useState<{ category: keyof PushPrefs; title: string; body: string; url: string } | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [pushSending, setPushSending] = useState(false);
  const submitPush = async () => {
    if (!pushForm) return;
    if (!pushForm.title.trim() || !pushForm.body.trim()) { setPushStatus('Add a title and a message.'); return; }
    if (!confirm(`Send this push to everyone with "${PUSH_CATEGORIES.find((c) => c.id === pushForm.category)?.label}" turned on?`)) return;
    setPushSending(true); setPushStatus(null);
    try { const r = await sendBroadcast(pushForm.category, pushForm.title, pushForm.body, pushForm.url || '/'); setPushStatus(`Sent to ${r.sent ?? 0} of ${r.total ?? 0} devices${r.failed ? ` · ${r.failed} failed` : ''}${r.removed ? ` · ${r.removed} expired removed` : ''}.`); }
    catch (e) { setPushStatus(e instanceof Error ? e.message : 'Send failed'); }
    finally { setPushSending(false); }
  };
  useEffect(() => {
    registerServiceWorker();
    if (!('serviceWorker' in navigator)) return;
    const onMsg = (e: MessageEvent) => { const d = e.data as { type?: string; url?: string } | null; if (d?.type === 'ozone-open') { if ((d.url ?? '').includes('chat=crew')) { setChatTab('crew'); setShowChat(true); } } };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);
  const [wallet, setWallet] = useState<WalletRow | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [showStore, setShowStore] = useState(false);
  const [checkoutLoadingId, setCheckoutLoadingId] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutSuccess, setCheckoutSuccess] = useState(false);
  const [locationStatus, setLocationStatus] = useState<'idle' | 'loading' | 'ready' | 'denied'>('idle');
  const [locationErr, setLocationErr] = useState<GeoErrCode>(0);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  // Load the signed-in player's membership so subscriber cashouts unlock (refresh when the tab regains focus, e.g. after Stripe checkout).
  useEffect(() => {
    const uid = session?.user.id;
    if (!uid) { setSubscription(null); return; }
    let on = true;
    const load = () => { fetchSubscription().then((sub) => { if (on) setSubscription(sub); }).catch(() => {}); };
    load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', load);
    return () => { on = false; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', load); };
  }, [session?.user.id]);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [payoutMethod, setPayoutMethod] = useState('cashapp');
  const [payoutHandle, setPayoutHandle] = useState('');
  const [withdrawLoading, setWithdrawLoading] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [withdrawSuccess, setWithdrawSuccess] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [readNotifications, setReadNotifications] = useState<string[]>([]);
  const [nameDraft, setNameDraft] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [showFriends, setShowFriends] = useState(false);
  const [showSendSparks, setShowSendSparks] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [ambientOn, setAmbientOn] = useState(false);
  const toggleAmbient = () => { if (ambientOn) { stopAmbient(); setAmbientOn(false); localStorage.setItem('ozone_ambient', '0'); } else { startAmbient(); setAmbientOn(true); localStorage.setItem('ozone_ambient', '1'); } };
  useEffect(() => { if (localStorage.getItem('ozone_ambient') !== '1') return; const go = () => { startAmbient(); setAmbientOn(true); window.removeEventListener('pointerdown', go); }; window.addEventListener('pointerdown', go); return () => window.removeEventListener('pointerdown', go); }, []);
  const [dailyBonus, setDailyBonus] = useState<{ amount: number; streak: number } | null>(null);
  const [streak, setStreak] = useState<{ days: number; today: boolean }>({ days: 0, today: false });
  const loadStreak = async () => {
    const { data } = await supabase.from('daily_bonus_claims').select('day, streak').order('day', { ascending: false }).limit(1);
    const row = data?.[0] as { day: string; streak: number } | undefined;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const y = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    if (!row || (row.day !== today && row.day !== y)) setStreak({ days: 0, today: false });
    else setStreak({ days: row.streak, today: row.day === today });
  };
  const claimStreak = async () => {
    if (streak.today) { openMap(); return; }
    const { data } = await supabase.rpc('claim_daily_bonus', { p_player_id: playerId });
    const r = data as { claimed?: boolean; amount?: number; streak?: number } | null;
    if (r?.claimed) { setDailyBonus({ amount: r.amount ?? 0, streak: r.streak ?? 1 }); fetchWallet(playerId).then((w) => { if (w) setWallet(w); }); setTimeout(() => setDailyBonus(null), 6000); mascotCheer('streak'); }
    loadStreak();
  };
  const [showAdminLand, setShowAdminLand] = useState(false);
  const [showBounty, setShowBounty] = useState(false); useBountyDeepLink(() => setShowLiveMap(true));
  const [signups, setSignups] = useState<{ email: string; joined: string; username: string | null }[] | null>(null);
  const isAdmin = (session?.user.email ?? '').toLowerCase() === 'odrich217@gmail.com';
  const crewUnread = useCrewUnread(session?.user.id, showChat);
  const battleBadge = useBattleBadge(session?.user.id, showBattles);
  const [payouts, setPayouts] = useState<{ id: string; email: string; username: string | null; amount_cents: number; payout_method: string | null; payout_handle: string | null; status: string; created_at: string }[] | null>(null);
  const openPayouts = async () => { const { data, error } = await supabase.rpc('admin_payouts'); if (error) { alert(error.message); return; } setPayouts(data ?? []); };
  const setPayout = async (id: string, status: 'paid' | 'rejected') => { if (status === 'rejected' && !confirm('Reject and return the sparks to the player?')) return; const { error } = await supabase.rpc('admin_set_payout', { p_id: id, p_status: status }); if (error) { alert(error.message); return; } openPayouts(); };
  const [drops, setDrops] = useState<{ id: string; business_name: string; bonus: number; cell_key: string }[] | null>(null);
  const [dropForm, setDropForm] = useState({ name: '', coords: '', bonus: '10', days: '30' });
  const openDrops = async () => { const { data, error } = await supabase.from('sponsored_drops').select('id, business_name, bonus, cell_key').order('created_at', { ascending: false }); if (error) { alert(error.message); return; } setDrops(data ?? []); };
  const useMyCoords = () => navigator.geolocation.getCurrentPosition((p) => setDropForm((f) => ({ ...f, coords: `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}` })), () => alert('Location unavailable'), { enableHighAccuracy: true });
  const createDrop = async () => { const [la, ln] = dropForm.coords.split(',').map((x) => parseFloat(x.trim())); if (!dropForm.name.trim() || Number.isNaN(la) || Number.isNaN(ln)) { alert('Add a business name and coordinates.'); return; } const { error } = await supabase.rpc('admin_create_drop', { p_name: dropForm.name, p_lat: la, p_lng: ln, p_bonus: parseInt(dropForm.bonus, 10), p_days: parseInt(dropForm.days, 10) }); if (error) { alert(error.message); return; } setDropForm({ name: '', coords: '', bonus: '10', days: '30' }); openDrops(); };
  const endDrop = async (id: string) => { if (!confirm('End this sponsored drop now?')) return; const { error } = await supabase.rpc('admin_end_drop', { p_id: id }); if (error) { alert(error.message); return; } openDrops(); };
  const openSignups = async () => { const { data, error } = await supabase.rpc('admin_signups'); if (error) { alert(error.message); return; } setSignups(data ?? []); };
  const manageMembership = async () => { try { window.location.href = await openBillingPortal(); } catch (e) { alert(e instanceof Error && e.message.includes('No subscription') ? 'No active membership yet. Join Walk & Earn first.' : (e instanceof Error ? e.message : 'Could not open billing.')); } };
  const mapRef = useRef<HTMLElement | null>(null);

  // ---- Daily quests + XP (local per user; rewards are non-cashable arcade sparks) ----
  useEffect(() => {
    // Cloud save: pull a newer save from another device before progress loads, then keep syncing.
    restoreCloudSave(session?.user);
    setProgressUser(session?.user.id);
    return startCloudSync(session?.user.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);
  const progress = useProgress();
  const quests = progress.quests;
  const [questError, setQuestError] = useState<string | null>(null);
  const [claimingQuest, setClaimingQuest] = useState<string | null>(null);
  const [showChest, setShowChest] = useState(false);
  const [countBump, setCountBump] = useState(false);
  const prevDone = useRef(progress.doneCount);
  useEffect(() => {
    if (progress.doneCount > prevDone.current) { setCountBump(true); const t = setTimeout(() => setCountBump(false), 700); prevDone.current = progress.doneCount; return () => clearTimeout(t); }
    prevDone.current = progress.doneCount;
  }, [progress.doneCount]);
  const openQuestGame = (q: QuestView) => {
    setActiveTab('explore');
    if (q.game === 'spark_run' || q.game === 'any') setShowGame(true);
    else if (q.game === 'temple') setShowTemple(true);
    else if (q.game === 'floppy') setShowFloppy(true);
    else if (q.game === 'nyc') setShowNYC(true);
    else if (q.game === 'mancala') setShowMancala(true);
    else if (q.game === 'drunk') setShowDrunk(true);
    else if (q.game === 'livemap' || q.game === 'walk') setShowLiveMap(true);
  };
  const handleQuest = async (q: QuestView) => {
    if (q.claimed) return;
    if (!q.done) { sfx.tap(); openQuestGame(q); return; }
    setQuestError(null); setClaimingQuest(q.id);
    try {
      const ok = await claimQuest(playerId, q.id);
      if (ok) {
        sfx.claim(); haptic([10, 30, 10]); refreshWallet();
        const last = quests.filter((x) => x.id !== q.id).every((x) => x.claimed);
        if (last) setTimeout(() => setShowChest(true), 450); else mascotCheer('quest');
      }
    } catch (e) { setQuestError(e instanceof Error ? e.message : 'Could not claim that quest.'); }
    finally { setClaimingQuest(null); }
  };
  const nextLevelReward = progress.unclaimedLevelRewards[0];
  const prevLevel = useRef(progress.level);
  useEffect(() => { if (progress.level > prevLevel.current) setTimeout(() => mascotCheer('levelUp'), 600); prevLevel.current = progress.level; }, [progress.level]);

  // The player id must follow the ACCOUNT, not the browser/domain. Look up the wallet this
  // account already owns before using a local id, so switching devices or domains never
  // shows an empty wallet.
  const [playerId, setPlayerId] = useState('');
  useEffect(() => {
    const uid = session?.user.id;
    if (!uid) { setActivePlayerId(null); setPlayerId(getOrCreatePlayerId()); return; }
    let on = true;
    setPlayerId('');
    resolvePlayerId(uid).then((id) => { if (on) { setActivePlayerId(id); setPlayerId(id); } }).catch(() => { if (on) { const id = getOrCreatePlayerId(uid); setActivePlayerId(id); setPlayerId(id); } });
    return () => { on = false; };
  }, [session?.user.id]);
  const username = getUsername(session?.user);
  const readKey = `${READ_NOTIFICATIONS_KEY}_${session?.user.id ?? 'guest'}`;
  const unreadCount = NOTIFICATIONS.filter((n) => !readNotifications.includes(n.id)).length;

  useEffect(() => {
    try {
      const stored = localStorage.getItem(readKey);
      setReadNotifications(stored ? JSON.parse(stored) : []);
    } catch {
      setReadNotifications([]);
    }
  }, [readKey]);

  const toggleNotifications = () => {
    const next = !showNotifications;
    setShowNotifications(next);
    setShowMenu(false);
    if (next) {
      const allIds = NOTIFICATIONS.map((n) => n.id);
      setReadNotifications(allIds);
      localStorage.setItem(readKey, JSON.stringify(allIds));
    }
  };

  // Keep a public profile row in sync so other players can find this username (needs find-friends.sql; errors are ignored until then).
  useEffect(() => {
    if (!session?.user.id || !username) return;
    supabase.from('profiles').upsert({ id: session.user.id, username }).then(() => {}, () => {});
  }, [session?.user.id, username]);

  const saveUsername = async () => {
    const value = nameDraft.trim();
    if (value.length < 3 || value.length > 20 || !/^[A-Za-z0-9_.-]+$/.test(value)) {
      setNameError('Use 3-20 letters, numbers, dots, dashes, or underscores.');
      return;
    }
    setNameError(null);
    setNameSaving(true);
    const { data, error } = await supabase.auth.updateUser({ data: { username: value } });
    setNameSaving(false);
    if (error) { setNameError('Could not save your name. Try again.'); return; }
    if (data.user) setSession((prev) => (prev ? { ...prev, user: data.user } : prev));
    setNameDraft('');
  };

  const openMap = () => {
    setActiveTab('explore');
    setSelectedPoint(null);
    window.setTimeout(() => mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const requestLocation = () => {
    setLocationStatus('loading');
    getPositionWithFallback(
      (coords) => {
        setLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationErr(0);
        setLocationStatus('ready');
      },
      (code) => {
        setLocation((prev) => prev ?? FALLBACK_LOCATION);
        setLocationErr(code);
        setLocationStatus('denied');
      },
    );
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (_event === 'PASSWORD_RECOVERY') { try { sessionStorage.setItem(RESET_FLAG, '1'); } catch { /* ignore */ } setResetLinkError(false); setRecovering(true); }
      setSession(nextSession);
      setAuthLoading(false);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  const handleAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError('');
    setAuthSubmitting(true);
    const result = authMode === 'login'
      ? await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword })
      : await supabase.auth.signUp({ email: authEmail, password: authPassword, options: { data: { username: authUsername.trim() } } });
    setAuthSubmitting(false);
    if (result.error) {
      setAuthError('That sign-in could not be completed. Check your details and try again.');
    }
  };

  useEffect(() => {
    if (!session || !playerId) return;
    let active = true;
    (async () => {
      try {
        const [w, p] = await Promise.all([ensureWallet(playerId), fetchProducts()]);
        if (!active) return;
        setWallet(w);
        if (w.player_id && w.player_id !== playerId) { setActivePlayerId(w.player_id); setPlayerId(w.player_id); }
        setProducts(p);
      } catch (err) {
        console.error('Failed to load wallet or products', err);
      }
    })();
    return () => { active = false; };
  }, [playerId, session]);

  useEffect(() => {
    if (!session) return;
    requestLocation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  useEffect(() => {
    if (!session?.user.id || !playerId) return;
    supabase.rpc('claim_daily_bonus', { p_player_id: playerId }).then(({ data }) => {
      const r = data as { claimed?: boolean; amount?: number; streak?: number } | null;
      if (r?.claimed) { setDailyBonus({ amount: r.amount ?? 0, streak: r.streak ?? 1 }); fetchWallet(playerId).then((w) => { if (w) setWallet(w); }); setTimeout(() => setDailyBonus(null), 6000); }
      loadStreak();
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id, playerId]);

  useEffect(() => {
    const uid = session?.user.id;
    const ref = localStorage.getItem(REF_KEY);
    if (!uid || !ref || !playerId) return;
    localStorage.removeItem(REF_KEY);
    if (ref === uid) return;
    supabase.rpc('accept_referral', { p_ref: ref, p_player_id: playerId }).then(() => { fetchWallet(playerId).then((w) => { if (w) setWallet(w); }); });
    if (window.location.search.includes('ref=')) window.history.replaceState({}, '', window.location.pathname);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id, playerId]);

  useEffect(() => {
    if (!playerId) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('checkout') === 'success') {
      setCheckoutSuccess(true);
      window.history.replaceState({}, '', window.location.pathname);
      const poll = async () => {
        for (let i = 0; i < 8; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          const w = await fetchWallet(playerId);
          if (w && (!wallet || w.sparks > wallet.sparks)) {
            setWallet(w);
            break;
          }
        }
      };
      poll();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId]);

  const handleBuy = async (product: Product) => {
    setCheckoutError(null);
    setCheckoutLoadingId(product.id);
    try {
      const url = await startCheckout(product.id, playerId);
      window.location.href = url;
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setCheckoutLoadingId(null);
    }
  };

  const sparkBalance = wallet?.sparks ?? 0;

  const handleBuyCharacter = (character: Character) => {
    if (ownedCharacters.includes(character.id)) {
      setActiveCharacter(character);
      setShowCharacters(false);
      return;
    }
    if (sparkBalance < character.cost) {
      setCharacterError('Not enough sparks. Play Spark Run or collect drops to earn more.');
      return;
    }
    creditSparks(playerId, -character.cost, 'character_purchase', character.id)
      .then(() => {
        const next = [...ownedCharacters, character.id];
        setOwnedCharacters(next);
        localStorage.setItem(OWNED_KEY, JSON.stringify(next));
        setActiveCharacter(character);
        setShowCharacters(false);
        fetchWallet(playerId).then((w) => { if (w) setWallet(w); });
      })
      .catch(() => setCharacterError('Purchase failed. Try again.'));
  };

  const refreshWallet = () => { fetchWallet(playerId).then((w) => { if (w) setWallet(w); }); };

  const isSubscriber = subscription?.status === 'active' &&
    (!subscription.current_period_end || new Date(subscription.current_period_end) > new Date());

  const handleWithdraw = async () => {
    setWithdrawError(null);
    setWithdrawSuccess(false);
    const amount = parseInt(withdrawAmount, 10);
    if (!amount || amount < 1000) {
      setWithdrawError('Minimum cashout is $10 (1,000 sparks).');
      return;
    }
    if (amount > sparkBalance) {
      setWithdrawError("You don't have that many sparks.");
      return;
    }
    setWithdrawLoading(true);
    try {
      if (payoutHandle.trim().length < 3) { setWithdrawError(payoutMethod === 'cashapp' ? 'Enter your Cash App $cashtag.' : 'Enter your PayPal email.'); return; }
      await requestWithdrawal(amount, payoutMethod, payoutHandle.trim());
      setWithdrawSuccess(true);
      setWithdrawAmount('');
      const [w, list] = await Promise.all([fetchWallet(playerId), fetchWithdrawals()]);
      if (w) setWallet(w);
      setWithdrawals(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Withdrawal failed.';
      setWithdrawError(msg);
    } finally {
      setWithdrawLoading(false);
    }
  };

  const collectPoint = () => {
    setSelectedPoint(null);
    const reward = selectedPoint?.reward ?? 0;
    creditSparks(playerId, reward, 'drop_collect', selectedPoint ? String(selectedPoint.id) : undefined).then(() => {
      reportGameResult('livemap', reward);
      fetchWallet(playerId).then((w) => { if (w) setWallet(w); });
    }).catch(() => {});
  };

  if (authLoading) return <main className="auth-shell"><div className="auth-card"><Loader2 className="spin" size={24} /><span>Connecting to your field…</span></div></main>;

  if (recovering && (resetLinkError || !session)) return <main className={`auth-shell theme-${theme}`}><div className="auth-card"><p className="eyebrow">OZONE PLAY / FIELD ACCESS</p><h1>That link expired</h1><p className="auth-copy">Email links only work once and expire after a while. Send yourself a new reset link, then open the newest email on this phone.</p><button className="primary-button full" onClick={() => { clearRecoveryFlag(); setRecovering(false); setResetLinkError(false); setAuthMode('forgot'); setAuthError(''); setShowAuth(true); }}>Send a new reset link</button><button className="auth-switch" onClick={() => { clearRecoveryFlag(); setRecovering(false); setResetLinkError(false); setShowAuth(false); }}>← Back to Ozone Play</button></div></main>;
  if (session && recovering) return <NewPassword theme={theme} onDone={() => { clearRecoveryFlag(); setRecovering(false); }} />;

  if (!session && !showAuth) return <Landing onStart={() => { setAuthMode('signup'); setAuthError(''); setShowAuth(true); }} onSignIn={() => { setAuthMode('login'); setAuthError(''); setShowAuth(true); }} />;

  if (!session) return <main className={`auth-shell theme-${theme}`}><div className="auth-card"><img className="auth-mascot" src="/assets/Gemini_Generated_Image__(1).jpg" alt="Ozone Play field mascot" /><p className="eyebrow">OZONE PLAY / FIELD ACCESS</p>{authMode === 'forgot' ? <ForgotPassword initialEmail={authEmail} onBack={() => { setAuthMode('login'); setAuthError(''); }} /> : <><h1>{authMode === 'login' ? 'Welcome back, operator.' : 'Claim your field name.'}</h1><p className="auth-copy">Sign in to save your sparks, unlock live location, and keep every run tied to your account.</p><form onSubmit={handleAuth}>{authMode === 'signup' && <label>Field name (username)<input type="text" value={authUsername} onChange={(event) => setAuthUsername(event.target.value)} required minLength={3} maxLength={20} pattern="[A-Za-z0-9_.\-]+" title="3-20 letters, numbers, dots, dashes, or underscores" autoComplete="username" /></label>}<label>Email<input type="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} required autoComplete="email" /></label><label>Password<input type="password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} required minLength={6} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} /></label>{authError && <p className="auth-error">{authError}</p>}<button className="primary-button full" type="submit" disabled={authSubmitting}>{authSubmitting ? <Loader2 className="spin" size={16} /> : authMode === 'login' ? 'Enter Ozone Play' : 'Create account'}</button></form><button className="auth-switch" onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setAuthError(''); }}>{authMode === 'login' ? 'New here? Create an account' : 'Already have an account? Sign in'}</button>{authMode === 'login' && <button className="auth-switch" style={{ marginTop: 8 }} onClick={() => { setAuthMode('forgot'); setAuthError(''); }}>Forgot password?</button>}</>}<button className="auth-switch" style={{ color: '#84939a', marginTop: 10 }} onClick={() => { setShowAuth(false); setAuthError(''); }}>← Back to Ozone Play overview</button></div></main>;

  return (
    <main className={`app-shell theme-${theme}`}>
      <div className="ambient ambient-left" />
      <div className="ambient ambient-right" />
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark"><ScanLine size={20} strokeWidth={2.5} /></div>
          <div>
            <div className="brand-name">OZONE <span>PLAY</span></div>
            <div className="brand-subtitle">CASH QUEST / FIELD 01</div>
          </div>
        </div>
        <div className="topbar-actions">
          <button className="theme-toggle" aria-label={`Switch theme. Current theme: ${theme}`} onClick={() => { setTheme(THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]); sfx.tap(); }}><span className="theme-toggle-icon">{theme === 'dark' ? <Moon size={14} /> : theme === 'white' ? <Sun size={14} /> : theme === 'pink' ? <Heart size={14} /> : <Palette size={14} />}</span><span>{theme === 'white' ? 'light' : theme}</span></button>
          <button className="icon-button chat-dot-button" aria-label={crewUnread ? 'Chat, new crew messages' : 'Chat with Ozone'} title="Chat with Ozone & your crew" onClick={() => openChat(crewUnread ? 'crew' : undefined)}><MessageCircle size={18} />{crewUnread && <i />}</button>
          <button className="icon-button" aria-label="Settings: theme, sounds, Ozone" title="Settings" onClick={() => { setShowSettings(true); setShowMenu(false); setShowNotifications(false); }}><SettingsIcon size={18} /></button>
          <button className="icon-button ambient-button" aria-label={ambientOn ? 'Turn calming sounds off' : 'Turn calming sounds on'} title="Calming sounds" onClick={toggleAmbient} style={{ fontSize: 16 }}>{ambientOn ? '🔊' : '🔈'}</button><SfxToggle /><button className="icon-button" aria-label="Invite friends" onClick={() => setShowInvite(true)}><Share2 size={18} /></button>
          <button className="icon-button notification-button" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} aria-expanded={showNotifications} onClick={toggleNotifications}><Bell size={19} />{unreadCount > 0 && <i />}</button>
          <button className="level-chip" onClick={() => setActiveTab('quests')} aria-label={`Level ${progress.level}, ${progress.into} of ${progress.need} XP`}><LevelRing level={progress.level} into={progress.into} need={progress.need} size={34} /><small>LVL {progress.level}<i>{progress.into}/{progress.need} XP</i></small></button>
          <button className="profile-chip" onClick={() => { setShowMenu(!showMenu); setShowNotifications(false); }}>
            <span className="avatar">{(username || session.user.email || '?').charAt(0).toUpperCase()}</span><span className="profile-name">{username ? username.toUpperCase() : 'SET NAME'}</span><ChevronRight size={16} />
          </button>
          {showNotifications && <div className="profile-menu" style={{ width: 280, zIndex: 30 }}><strong>Notifications</strong>{NOTIFICATIONS.map((n) => <div key={n.id} style={{ display: 'grid', gap: 3, paddingTop: 9, borderTop: '1px solid #26343a' }}><b style={{ fontSize: 12, fontWeight: 600 }}>{n.title}</b><span>{n.body}</span></div>)}<button onClick={() => setShowNotifications(false)}>Close</button></div>}
          {showMenu && <div className="profile-menu" style={{ zIndex: 30 }}><strong>{username || 'Field Operator'}</strong><span>{session.user.email}</span>{!username && <div style={{ display: 'grid', gap: 6, marginTop: 6 }}><span>Pick your field name</span><input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="username" maxLength={20} style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 9, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 12 }} />{nameError && <span style={{ color: '#efad93' }}>{nameError}</span>}<button onClick={saveUsername} disabled={nameSaving}>{nameSaving ? 'Saving…' : 'Save name'}</button></div>}<button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => openChat()}><MessageCircle size={13} /> Chat with Ozone</button><button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => openChat('crew')}><Users size={13} /> Crew chat</button><button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowInvite(true); setShowMenu(false); }}><Share2 size={13} /> Invite friends</button><button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowFriends(true); setShowMenu(false); }}><Users size={13} /> Find friends</button>{(SPARK_GIFTS_PUBLIC || isAdmin) && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowSendSparks(true); setShowMenu(false); }}>🎁 Send sparks</button>}<button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); setShowSettings(true); }}><SettingsIcon size={13} /> Settings · theme &amp; sounds</button><button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); manageMembership(); }}>Manage membership</button><a href="/terms.html" style={{ fontSize: 12, color: 'inherit', opacity: .8, padding: '4px 0' }}>Terms, privacy &amp; refunds</a>{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); openSignups(); }}>📈 Player signups</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); setShowAdminLand(true); }}>🏡 Land &amp; goals</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); openPayouts(); }}>💸 Payout requests</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); openDrops(); }}>📍 Sponsored drops</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); openRadio(true); }}>🎧 Listen party</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); setShowBounty(true); }}>💰 Golden Bounty</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); openRaidAdmin(); }}>👹 Boss raid</button>}{isAdmin && <button style={{ display: 'flex', alignItems: 'center', gap: 6 }} onClick={() => { setShowMenu(false); setPushStatus(null); setPushForm({ category: 'quests', title: '', body: '', url: '/' }); }}>🔔 Send push</button>}<a href="mailto:odrich217@gmail.com?subject=Feature%20my%20business%20on%20Ozone%20Play" style={{ fontSize: 12, color: 'inherit', opacity: .8, padding: '4px 0' }}>⭐ Feature your business</a><button onClick={() => setShowMenu(false)}>Close menu</button></div>}
        </div>
      </header>

      <section className="content-grid">
        <div className="main-column">
          <div className="welcome-row">
            <div><p className="eyebrow">{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).toUpperCase()}</p><h1>Make the city <em>yours.</em></h1><p className="intro">Discover signal drops, master skill runs, and turn your route into rewards.</p></div>
            <button type="button" className="streak-badge" onClick={claimStreak} style={{ cursor: 'pointer', font: 'inherit', color: 'inherit', textAlign: 'left' }}><span className="streak-flame">◆</span><div><strong>{streak.days} day streak</strong><small>{streak.today ? 'Bonus claimed. Tap to explore' : streak.days ? 'Tap to claim today\'s bonus' : 'Tap to start your streak'}</small></div></button>
          </div>

          <GoldenBountyBanner pos={location} onOpen={() => { setActiveTab('explore'); setShowLiveMap(true); }} />

          <div className="xp-strip"><LevelRing level={progress.level} into={progress.into} need={progress.need} size={46} /><div className="xp-copy"><strong>Level {progress.level}</strong><small>{progress.need - progress.into} XP to level {progress.level + 1} · play, win, and finish quests</small><div className="xp-bar"><i style={{ width: `${(progress.into / progress.need) * 100}%` }} /></div></div>{nextLevelReward && <button onClick={() => { claimLevelReward(playerId, nextLevelReward).then((ok) => { if (ok) { sfx.claim(); refreshWallet(); } }).catch((e) => setQuestError(e instanceof Error ? e.message : 'Could not claim.')); }}>+{levelReward(nextLevelReward)} lvl {nextLevelReward}</button>}</div>

          <div className="hero-card">
            <div className="hero-copy"><div className="live-pill"><span /> CITY DROP SCAN</div><h2>Your city is<br /><strong>calling.</strong></h2><p>Scan nearby cafes, markets, shops, and restaurants for live drops you can visit.</p><button className="primary-button" onClick={openMap}>Open live map <ArrowUpRight size={16} /></button></div>
            <img className="mascot-image" src="/assets/Gemini_Generated_Image__(1).jpg" alt="Ozone Play mascot holding a signal orb" />
            <OzoneOrb />
            <div className="hero-stats"><span><strong>05</strong><small>active drops</small></span><span><strong>0.8<small>mi</small></strong><small>search radius</small></span></div>
          </div>

          <div className="section-heading"><div><p className="eyebrow">YOUR FIELD GUIDE</p><h2>What&apos;s calling you</h2></div><button className="text-button" onClick={() => setActiveTab('quests')}>View all <ChevronRight size={16} /></button></div>
          <div className="quest-row">
            <button className="quest-card feature-quest" onClick={() => setShowGame(true)}><div className="quest-top"><span className="quest-icon orange"><Gamepad2 size={20} /></span><span className="quest-tag">ARCADE RUN</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Spark Run</h3><p>Grab coins, dodge blocks, build combos.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>120 sparks</b></span><span>playing</span></div></div><div className="quest-art"><div className="pulse-line" /><div className="pulse-orb" /></div></button>
            <button className="quest-card mancala-card" onClick={() => setShowMancala(true)}><div className="quest-top"><span className="quest-icon gold"><Dribbble size={20} /></span><span className="quest-tag">COURT</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Ozone Hoops</h3><p>Swipe to shoot. HORSE vs Ozone or a 60s shootout.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>250 sparks</b></span><span>vs AI</span></div></div></button>
            <button className="quest-card drunk-card" onClick={() => setShowDrunk(true)}><div className="quest-top"><span className="quest-icon purple"><Wine size={20} /></span><span className="quest-tag">PARTY MODE</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Odizzyyy Boosy Juicy</h3><p>A family party card game. Sip juice, set silly rules.</p><div className="quest-meta"><span><Wine size={14} /> All ages</span><span>multiplayer</span></div></div></button>
            <button className="quest-card nyc-card" onClick={() => setShowNYC(true)}><div className="quest-top"><span className="quest-icon sky"><Star size={20} /></span><span className="quest-tag">NYC SHOOTER</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>NYC Star Crush</h3><p>Shoot falling stars over the Manhattan skyline.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>200 sparks</b></span><span>arcade</span></div></div></button>
            <button className="quest-card temple-card" onClick={() => setShowTemple(true)}><div className="quest-top"><span className="quest-icon amber"><Coins size={20} /></span><span className="quest-tag">TEMPLE RUN</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Temple Mario Run</h3><p>Auto-runner with jumps, platforms, and coins.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>180 sparks</b></span><span>arcade</span></div></div></button>
            {(SPLASH_RUSH_PUBLIC || isAdmin) && <button className="quest-card splash-card" onClick={() => setShowSplash(true)}><div className="quest-top"><span className="quest-icon sky"><Waves size={20} /></span><span className="quest-tag">{SPLASH_RUSH_PUBLIC ? 'NEW · WATER SLIDE' : 'ADMIN TEST · WATER SLIDE'}</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Splash Rush</h3><p>Race 5 riders down a twisty water slide. Bump them off, fly the shortcuts.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>150 sparks</b></span><span>racing</span></div></div></button>}
            {(BRAWL_PUBLIC || isAdmin) && <button className="quest-card brawl-card-home" onClick={() => setShowBrawl(true)}><div className="quest-top"><span className="quest-icon brawl"><Swords size={20} /></span><span className="quest-tag">{BRAWL_PUBLIC ? 'NEW · STREET FIGHT' : 'ADMIN TEST · STREET FIGHT'}</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Block Brawl</h3><p>Street fights on the Centerville strip. Tap to punch, swipe to kick, walk to charge your Ultra.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>150 sparks</b></span><span>fighting</span></div></div></button>}
            {(SLING_PUBLIC || isAdmin) && <button className="quest-card sling-card-home" onClick={() => setShowSling(true)}><div className="quest-top"><span className="quest-icon sling"><Car size={20} /></span><span className="quest-tag">{SLING_PUBLIC ? 'NEW · SLINGSHOT CAR' : 'ADMIN TEST · SLINGSHOT CAR'}</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Sling Rider</h3><p>Slingshot a tiny RC car down a giant Centerville strip. Upgrade it and go farther.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>150 sparks</b></span><span>driving</span></div></div></button>}
            {(HIGHWAY_PUBLIC || isAdmin) && <button className="quest-card highway-card-home" onClick={() => setShowHighway(true)}><div className="quest-top"><span className="quest-icon highway"><CarFront size={20} /></span><span className="quest-tag">{HIGHWAY_PUBLIC ? 'NEW · NIGHT RACER' : 'ADMIN TEST · NIGHT RACER'}</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Ozone Highway</h3><p>Weave through night traffic on Centerville Hwy. Near misses fill your nitro.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>150 sparks</b></span><span>racing</span></div></div></button>}
            {(GROW_PUBLIC || isAdmin) && <button className="quest-card grow-card-home" onClick={() => setShowGrow(true)}><div className="quest-top"><span className="quest-icon grow"><Sprout size={20} /></span><span className="quest-tag">{GROW_PUBLIC ? 'NEW · GROW WITH ME' : 'ADMIN TEST · GROW WITH ME'}</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Grow With Me</h3><p>Raise a plant, a pet or a family. Feed it, play, check in every day and watch it grow for real over a whole year.</p><div className="quest-meta"><span><Heart size={14} /> Daily care</span><span>real time</span></div></div></button>}
            {session && <FeaturedGamesCards isAdmin={isAdmin} />}
            <button className="quest-card talk-card" onClick={() => setShowTalk(true)}><div className="quest-top"><span className="quest-icon purple"><MessageCircle size={20} /></span><span className="quest-tag">NEW · TALKING BUDDIES</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Talking Buddies</h3><p>Talk, tickle, call, and mix potions with Ozone, Volt, Ember and Nova.</p><div className="quest-meta"><span><Mic size={14} /> repeats you</span><span>record &amp; share</span></div></div></button><button className="quest-card floppy-card" onClick={() => setShowFloppy(true)}><div className="quest-top"><span className="quest-icon coral"><Bird size={20} /></span><span className="quest-tag">LAUNCH ARCADE</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Floppy Angry Bird</h3><p>Flap through pipes and smash pigs mid-flight.</p><div className="quest-meta"><span><Trophy size={14} /> Up to <b>160 sparks</b></span><span>arcade</span></div></div></button>
            <button className="quest-card walk-card" onClick={() => setShowWalk(true)}><div className="quest-top"><span className="quest-icon mint"><Footprints size={20} /></span><span className="quest-tag">FREE · WALK</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div><div className="quest-body"><h3>Walk for Sparks</h3><p>Walk or jog around your city and bank play sparks. Free for everyone.</p><div className="quest-meta"><span><Footprints size={14} /> Up to <b>200 sparks/day</b></span><span>free</span></div></div></button>
          </div>

          <div className="section-heading compact"><div><p className="eyebrow">PLAY AS</p><h2>Characters</h2></div><button className="text-button" onClick={() => setShowCharacters(true)}>View all <ChevronRight size={16} /></button></div>
          <div className="character-row">
            {CHARACTERS.map((c) => (
              <button key={c.id} className={`character-card ${activeCharacter.id === c.id ? 'active' : ''} ${!ownedCharacters.includes(c.id) ? 'locked' : ''}`} onClick={() => ownedCharacters.includes(c.id) ? setActiveCharacter(c) : setShowCharacters(true)}>
                <img src={c.image} alt={c.name} />
                <div>
                  <strong>{c.name}</strong>
                  <small>{c.perk}</small>
                </div>
                {!ownedCharacters.includes(c.id) && <span className="lock-badge"><Lock size={11} /> {c.cost}</span>}
                {activeCharacter.id === c.id && <span className="active-badge"><Check size={11} /> Active</span>}
              </button>
            ))}
            {photoChar ? (
              <button className={`character-card ${activeCharacter.id === 'photo' ? 'active' : ''}`} onClick={() => setActiveCharacter(photoChar)}>
                <img src={photoChar.image} alt={photoChar.name} style={{ objectFit: 'contain' }} />
                <div><strong>{photoChar.name}</strong><small>{photoChar.perk}</small></div>
                {activeCharacter.id === 'photo' && <span className="active-badge"><Check size={11} /> Active</span>}
                <span role="button" aria-label="Change photo" onClick={(e) => { e.stopPropagation(); photoInput.current?.click(); }} style={{ position: 'absolute', top: 6, left: 6, zIndex: 2, padding: '4px 8px', borderRadius: 999, background: 'rgba(0,0,0,.6)', color: '#fff', font: "700 11px system-ui, sans-serif" }}>📷 Change</span>
              </button>
            ) : (
              <button className="character-card" style={{ borderStyle: 'dashed' }} onClick={() => photoInput.current?.click()}>
                <span style={{ fontSize: 34, display: 'grid', placeItems: 'center', minHeight: 64 }}>📷</span>
                <div><strong>Your photo</strong><small>Pick from camera roll</small></div>
              </button>
            )}
            <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => { void pickRunnerPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          </div>

          <div className="section-heading compact"><div><p className="eyebrow">LIVE ACTIVITY</p><h2>Nearby operators</h2></div><span className="online-label"><i /> 1,284 online</span></div>
          <div className="activity-card"><div className="activity-avatars"><span className="avatar coral">M</span><span className="avatar blue">K</span><span className="avatar mint">A</span><span className="avatar plus">+9</span></div><div><strong>Your field is active</strong><p>12 operators just claimed drops in the city.</p></div><button className="icon-button small"><ArrowUpRight size={16} /></button></div>
        </div>

        <aside className="side-column">
          <div className="balance-card"><div className="card-label"><WalletIcon size={16} /> AVAILABLE BALANCE <Info size={14} /></div><div className="balance-amount"><span>$</span>0<span className="decimal">.00</span></div><div className="balance-footer"><span><ArrowUpRight size={14} /> +$0.00 this week</span><button onClick={() => setActiveTab('wallet')}>View wallet <ChevronRight size={14} /></button></div></div>
          <div className="spark-card"><div className="spark-icon"><Sparkles size={19} /></div><div><span>SPARKS</span><strong>{sparkBalance.toLocaleString()}</strong></div><button onClick={() => setShowStore(true)} aria-label="Get more sparks"><Plus size={17} /></button></div>
          <div className="side-section"><div className="section-heading compact"><div><p className="eyebrow">NEXT UP</p><h2>Daily quests</h2></div><span className={`quest-count ${countBump ? 'bump' : ''}`}>{progress.doneCount}/{quests.length}</span></div><div className="daily-list">{quests.map((quest) => { const Icon = QUEST_ICONS[quest.icon]; const ready = quest.done && !quest.claimed; return <button className={`daily-item ${quest.done ? 'completed' : ''} ${ready ? 'ready' : ''} ${quest.claimed ? 'claimed' : ''}`} key={quest.id} onClick={() => handleQuest(quest)} disabled={claimingQuest === quest.id}><span className={`daily-icon ${quest.done ? 'done' : ''}`}>{quest.claimed ? <Check size={17} /> : <Icon size={17} />}</span><span className="daily-copy"><strong>{quest.title}{isWalkQuest(quest) && <span className="walk-tag">WALK</span>}<em>{quest.progress.toLocaleString()}/{quest.total.toLocaleString()}</em></strong><small>{quest.detail}</small><span className="daily-progress"><i style={{ width: `${(quest.progress / quest.total) * 100}%` }} /></span></span>{ready ? <span className="claim-pill">{claimingQuest === quest.id ? <Loader2 size={12} className="spin" /> : <Gem size={12} />} Claim {quest.reward}</span> : <span className="daily-reward">{quest.claimed ? 'Claimed' : <><Gem size={12} /> {quest.reward}</>}</span>}</button>; })}</div>{questError && <p className="quest-error">{questError}</p>}<button className={`chest-row ${progress.allDone && !progress.chestClaimed ? 'ready' : ''} ${progress.chestClaimed ? 'claimed' : ''}`} onClick={() => progress.allDone && !progress.chestClaimed && setShowChest(true)}><Gift size={20} /><span>{progress.chestClaimed ? 'Bonus chest opened. New quests at midnight.' : progress.allDone ? `Bonus chest ready: +${CHEST_REWARD} sparks` : `Claim all ${quests.length} quests to unlock a +${CHEST_REWARD} bonus chest`}</span></button><small className="quest-reset">Resets in {fmtReset(msUntilMidnight())}</small></div>
          <div className="trust-card"><ShieldCheck size={18} /><div><strong>Skill-first rewards</strong><p>No chance mechanics. Your score earns your edge.</p></div></div>
        </aside>
      </section>

      <nav className="bottom-nav">{([['explore', Compass, 'Explore'], ['quests', Gamepad2, 'Play'], ['wallet', Banknote, 'Wallet']] as const).map(([tab, Icon, label]) => <button className={activeTab === tab ? 'active' : ''} onClick={() => (tab === 'explore' ? openMap() : setActiveTab(tab))} key={tab}><Icon size={20} /><span>{label}</span>{tab === 'quests' && battleBadge > 0 && <i className="bb-nav-dot" aria-label="Battle waiting" />}</button>)}<button onClick={() => { sfx.tap(); openRadio(); }} aria-label="Nycodizzyyy Radio and Oziion music"><Headphones size={20} /><span>Music</span></button></nav>

      {activeTab === 'explore' && <section className="map-drawer" ref={mapRef} style={{ scrollMarginTop: 12 }}><div className="drawer-header"><div><p className="eyebrow">LIVE CITY MAP / 0.8 MI</p><h2>Go collect nearby</h2><small className="map-subtitle">Drops are placed at local spots worth visiting.</small></div><button className={`location-pill location-${locationStatus}`} onClick={requestLocation}><MapPin size={13} /> {locationStatus === 'ready' ? 'LOCATION LOCKED' : locationStatus === 'loading' ? 'LOCATING…' : locationStatus === 'denied' ? 'ENABLE LOCATION' : 'LIVE LOCATION'}</button></div>{locationStatus === 'denied' && <p className="map-notice" role="status" style={{ margin: '0 6px 10px', padding: '8px 11px', borderRadius: 10, border: '1px solid #efad9355', background: '#efad9314', color: '#efad93', font: "500 10px 'DM Mono', monospace", letterSpacing: '.06em' }}>{locationHelp(locationErr).replace('Try again', 'ENABLE LOCATION')} Until then the map is centered on Times Square, NYC.</p>}<button className="primary-button" onClick={() => setShowLiveMap(true)} style={{ width: '100%', margin: '0 0 12px' }}><MapPin size={15} /> Open Live Map · earn &amp; own plots</button><div className="map-grid">{points.map((point) => <button key={point.id} className={`map-point ${point.tone}`} style={{ left: `${point.x}%`, top: `${point.y}%` }} onClick={() => setSelectedPoint(point)}><span className="point-pulse" /><span className="point-core"><Gem size={13} /></span></button>)}<div className="player-position" title={location ? `${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}` : 'Location not enabled'}><span /><small>{locationStatus === 'ready' ? 'YOU / LIVE' : location ? 'TIMES SQ' : 'YOU'}</small></div><div className="map-road road-one" /><div className="map-road road-two" /><div className="map-road road-three" /></div><div className="map-legend"><span><i className="legend-dot mint" /> Cafe / shop</span><span><i className="legend-dot coral" /> Market / food</span><span><i className="legend-dot gold" /> Rare drop</span></div></section>}
      {activeTab === 'quests' && <section className="overlay-panel"><button className="close-panel" onClick={() => setActiveTab('explore')}><X size={18} /></button><p className="eyebrow">QUEST BOARD / TODAY</p><h2>Choose your next run.</h2><p className="panel-subtitle">Every challenge is built around skill, speed, and showing up.</p><div className="xp-strip" style={{ marginTop: 14 }}><LevelRing level={progress.level} into={progress.into} need={progress.need} size={46} /><div className="xp-copy"><strong>Level {progress.level} · {progress.doneCount}/{quests.length} quests done</strong><small>Resets in {fmtReset(msUntilMidnight())}</small><div className="xp-bar"><i style={{ width: `${(progress.into / progress.need) * 100}%` }} /></div></div></div>{quests.map((quest) => { const Icon = QUEST_ICONS[quest.icon]; const ready = quest.done && !quest.claimed; return <button className={`large-quest ${ready ? 'ready' : ''}`} key={quest.id} onClick={() => handleQuest(quest)} disabled={quest.claimed || claimingQuest === quest.id}><span className="large-quest-icon">{quest.claimed ? <Check size={21} /> : <Icon size={21} />}</span><span><strong>{quest.title}{isWalkQuest(quest) && <span className="walk-tag">WALK</span>}</strong><small>{quest.detail} · {quest.progress.toLocaleString()}/{quest.total.toLocaleString()}</small></span>{ready ? <span className="claim-pill"><Gem size={12} /> Claim {quest.reward}</span> : <span className="large-reward">{quest.claimed ? 'Claimed' : <><Gem size={13} /> {quest.reward}</>}</span>}<ChevronRight size={17} /></button>; })}{questError && <p className="quest-error">{questError}</p>}<button className="large-quest" onClick={() => setShowGame(true)}><span className="large-quest-icon"><Gamepad2 size={21} /></span><span><strong>Spark Run arcade</strong><small>Play as {activeCharacter.name} · earn sparks</small></span><span className="large-reward"><Sparkles size={13} /> Up to 120</span><ChevronRight size={17} /></button><button className="large-quest" onClick={() => setShowCharacters(true)}><span className="large-quest-icon"><Users size={21} /></span><span><strong>Unlock characters</strong><small>Spend sparks on new runners</small></span><span className="large-reward"><Sparkles size={13} /> from 800</span><ChevronRight size={17} /></button><button className="large-quest" onClick={() => setShowMancala(true)}><span className="large-quest-icon"><Dribbble size={21} /></span><span><strong>Ozone Hoops</strong><small>HORSE vs Ozone · 60s shootout</small></span><span className="large-reward"><Sparkles size={13} /> Up to 250</span><ChevronRight size={17} /></button><button className="large-quest drunk-quest" onClick={() => setShowDrunk(true)}><span className="large-quest-icon"><Wine size={21} /></span><span><strong>Odizzyyy Boosy Juicy</strong><small>Family juice card party game</small></span><span className="large-reward"><Wine size={13} /> Party</span><ChevronRight size={17} /></button><button className="large-quest nyc-quest" onClick={() => setShowNYC(true)}><span className="large-quest-icon"><Star size={21} /></span><span><strong>NYC Star Crush</strong><small>Shoot stars over Manhattan</small></span><span className="large-reward"><Sparkles size={13} /> Up to 200</span><ChevronRight size={17} /></button><button className="large-quest temple-quest" onClick={() => setShowTemple(true)}><span className="large-quest-icon"><Coins size={21} /></span><span><strong>Temple Mario Run</strong><small>Auto-run, jump, collect coins</small></span><span className="large-reward"><Sparkles size={13} /> Up to 180</span><ChevronRight size={17} /></button><button className="large-quest" onClick={() => setShowTalk(true)}><span className="large-quest-icon"><MessageCircle size={21} /></span><span><strong>Talking Buddies</strong><small>Talk, tickle, call &amp; mix potions</small></span><span className="large-reward"><Mic size={13} /> New</span><ChevronRight size={17} /></button><button className="large-quest floppy-quest" onClick={() => setShowFloppy(true)}><span className="large-quest-icon"><Bird size={21} /></span><span><strong>Floppy Angry Bird</strong><small>Flap through pipes, smash pigs</small></span><span className="large-reward"><Sparkles size={13} /> Up to 160</span><ChevronRight size={17} /></button><button className="large-quest" onClick={() => { setActiveTab('explore'); openRadio(); }}><span className="large-quest-icon">🎧</span><span><strong>Nycodizzyyy Radio</strong><small>Unlock his album by walking · 1 track per 1,000 steps</small></span><span className="large-reward"><Footprints size={13} /> Walk</span><ChevronRight size={17} /></button>
        <QuestExtras playerId={playerId} onWalletUpdate={refreshWallet} />
      <button className="large-quest" onClick={() => setShowBattles(true)}><span className="large-quest-icon">⚔️</span><span><strong>⚔️ Buddy Battles{battleBadge > 0 && <span className="bb-badge">{battleBadge}</span>}</strong><small>Challenge a friend's buddy · wager sparks</small></span><span className="large-reward"><Sparkles size={13} /> Up to 100</span><ChevronRight size={17} /></button><button className="large-quest" onClick={() => setShowGhosts(true)}><span className="large-quest-icon">👻</span><span><strong>👻 Friendly Ghost Buddies</strong><small>Race a friend's ghost walk</small></span><span className="large-reward"><Sparkles size={13} /> 30</span><ChevronRight size={17} /></button></section>}
      {activeTab === 'wallet' && <section className="overlay-panel wallet-panel"><button className="close-panel" onClick={() => setActiveTab('explore')}><X size={18} /></button><p className="eyebrow">WALLET / PAYOUTS</p><h2>Your reward runway.</h2><div className="wallet-total"><small>AVAILABLE TO WITHDRAW</small><strong>${((wallet?.cashable_sparks ?? 0) / 100).toFixed(2)}</strong><span>{(wallet?.cashable_sparks ?? 0) >= 1000 ? 'Cashout unlocked.' : `Cash out at $10 · $${(Math.max(0, 1000 - (wallet?.cashable_sparks ?? 0)) / 100).toFixed(2)} to go`}</span></div><div className="wallet-actions"><button className="primary-button" onClick={() => document.getElementById('withdraw-section')?.scrollIntoView({ behavior: 'smooth' })}>Cash out <ArrowUpRight size={16} /></button><button onClick={() => setShowStore(true)}>Add funds <Plus size={16} /></button>{(SPARK_GIFTS_PUBLIC || isAdmin) && <button onClick={() => setShowSendSparks(true)}>🎁 Send</button>}</div><div className="wallet-sparks"><Sparkles size={18} /> <strong>{sparkBalance.toLocaleString()}</strong> sparks in your wallet</div><div className="withdraw-section" id="withdraw-section"><div className="withdraw-header"><strong><Banknote size={16} /> Redeem sparks for cash</strong><span className="withdraw-status active">Open to all · $10 min</span></div>{withdrawError && <div className="checkout-error">{withdrawError}</div>}{withdrawSuccess && <div className="withdraw-success"><CheckCircle2 size={15} /> Withdrawal requested. Your payout is being processed.</div>}<div className="withdraw-input-row"><select value={payoutMethod} onChange={(e) => setPayoutMethod(e.target.value)} disabled={withdrawLoading} style={{ padding: '10px', borderRadius: 10, background: '#10181d', color: '#e6eee9', border: '1px solid #34444a' }}><option value="cashapp">Cash App</option><option value="paypal">PayPal</option></select><input type="text" placeholder={payoutMethod === 'cashapp' ? '$cashtag' : 'PayPal email'} value={payoutHandle} onChange={(e) => setPayoutHandle(e.target.value)} maxLength={100} disabled={withdrawLoading} /></div><div className="withdraw-input-row"><input type="number" min="1000" max={wallet?.cashable_sparks ?? 0} placeholder="Sparks to redeem (min 1,000 = $10)" value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} disabled={withdrawLoading} /><button className="primary-button" onClick={handleWithdraw} disabled={withdrawLoading || (wallet?.cashable_sparks ?? 0) < 1000}>{withdrawLoading ? <Loader2 className="spin" size={15} /> : 'Request payout'}</button></div><small className="withdraw-footnote">{(wallet?.cashable_sparks ?? 0).toLocaleString()} cash-eligible sparks · only Live Map rent, drops and invite sparks can be cashed out · 1 spark = $0.01 · min 1,000 ($10)</small></div>{withdrawals.length > 0 && <div className="withdraw-history"><strong>Recent withdrawals</strong>{withdrawals.map((w) => <div key={w.id} className="withdraw-history-row"><span className={`withdraw-status-badge ${w.status}`}>{w.status}</span><span><Sparkles size={12} /> {w.sparks_used.toLocaleString()} sparks</span><span>${(w.amount_cents / 100).toFixed(2)}</span><span className="withdraw-date">{new Date(w.created_at).toLocaleDateString()}</span></div>)}</div>}<div className="wallet-note"><ShieldCheck size={18} /><p><strong>Built for trust.</strong> Anyone can cash out once they hit $10. Payouts are reviewed before release to protect the field.</p></div></section>}

      {selectedPoint && <div className="modal-backdrop" onClick={() => setSelectedPoint(null)}><div className="drop-modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setSelectedPoint(null)}><X size={17} /></button><div className={`modal-symbol ${selectedPoint.tone}`}><Gift size={24} /></div><p className="eyebrow">LIVE DROP / {selectedPoint.id.toString().padStart(2, '0')}</p><h2>{selectedPoint.label}</h2><div className="drop-venue"><strong>{selectedPoint.venue}</strong><span>{selectedPoint.category} · {selectedPoint.address}</span></div><p>Visit this local spot, show up at the drop, and collect your sparks when you arrive.</p><div className="drop-reward"><Gem size={17} /> +{selectedPoint.reward} sparks</div><button className="primary-button full" onClick={collectPoint}>Collect drop <ArrowUpRight size={16} /></button></div></div>}
      {showGame && <SparkRunGame character={activeCharacter} onClose={() => setShowGame(false)} onWalletUpdate={refreshWallet} />}

      {showMancala && <OzoneHoops character={activeCharacter} onClose={() => setShowMancala(false)} onWalletUpdate={refreshWallet} />}

      {showDrunk && <DrunkTeaDiamond onClose={() => setShowDrunk(false)} />}

      {showNYC && <NYCStarCrush character={activeCharacter} onClose={() => setShowNYC(false)} onWalletUpdate={refreshWallet} />}

      {showTemple && <TempleMarioRun character={activeCharacter} onClose={() => setShowTemple(false)} onWalletUpdate={refreshWallet} />}

      {showTalk && <TalkingBuddy onClose={() => setShowTalk(false)} />}
      {showFloppy && <FloppyAngryBird character={activeCharacter} onClose={() => setShowFloppy(false)} onWalletUpdate={refreshWallet} />}
      {showBrawl && <StreetBrawl character={activeCharacter} onClose={() => setShowBrawl(false)} onWalletUpdate={refreshWallet} />}
      {showSling && <SlingRider character={activeCharacter} onClose={() => setShowSling(false)} onWalletUpdate={refreshWallet} />}
      {showGrow && (GROW_PUBLIC || isAdmin) && <GrowWithMe onClose={() => setShowGrow(false)} onWalletUpdate={refreshWallet} isAdmin={isAdmin} />}
      {showHighway && <OzoneHighway character={activeCharacter} onClose={() => setShowHighway(false)} onWalletUpdate={refreshWallet} />}
      {showSplash && <SplashRush character={activeCharacter} onClose={() => setShowSplash(false)} onWalletUpdate={refreshWallet} />}

      {showInvite && session && <InviteFriends userId={session.user.id} onClose={() => setShowInvite(false)} />}
      <InstallPrompt />
      {showFriends && session && <FindFriends currentUserId={session.user.id} onClose={() => setShowFriends(false)} />}
      {showSendSparks && session && (SPARK_GIFTS_PUBLIC || isAdmin) && <SendSparks playerId={playerId} isAdmin={isAdmin} sparkBalance={sparkBalance} onClose={() => setShowSendSparks(false)} onSent={refreshWallet} />}
      {session && (SPARK_GIFTS_PUBLIC || isAdmin) && <SparkGiftInbox playerId={playerId} onWalletUpdate={refreshWallet} />}

      {showLiveMap && <LiveMap onClose={() => setShowLiveMap(false)} onWalletUpdate={refreshWallet} sparkBalance={sparkBalance} playerId={playerId} />}
      {session && <RaidHost isAdmin={isAdmin} hidden={showLiveMap} onWalletUpdate={refreshWallet} />}
      {showWalk && <WalkEarn onClose={() => setShowWalk(false)} onWalletUpdate={refreshWallet} />}
      {showBattles && <BuddyBattles userId={session?.user.id} playerId={playerId} onClose={() => setShowBattles(false)} onWalletUpdate={refreshWallet} />}
      {showGhosts && <GhostRaces playerId={playerId} onClose={() => setShowGhosts(false)} onWalletUpdate={refreshWallet} />}

      {showCharacters && <div className="modal-backdrop" onClick={() => setShowCharacters(false)}><div className="store-modal character-modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setShowCharacters(false)}><X size={17} /></button><p className="eyebrow">CHARACTERS / PLAYABLE RUNNERS</p><h2>Pick your runner.</h2><p className="store-subtitle">Each character changes your run speed and style. Unlock with sparks you earn in-game.</p>{characterError && <div className="checkout-error">{characterError}</div>}<div className="store-grid">{CHARACTERS.map((c) => {
          const owned = ownedCharacters.includes(c.id);
          const active = activeCharacter.id === c.id;
          const affordable = sparkBalance >= c.cost;
          return (
            <button key={c.id} className={`store-card character-store-card ${active ? 'active' : ''}`} onClick={() => handleBuyCharacter(c)} disabled={!owned && !affordable}>
              <img src={c.image} alt={c.name} className="character-store-img" />
              <div className="store-card-top"><Sparkles size={16} /><span>{c.name.toUpperCase()}</span></div>
              <div className="store-card-body"><strong>{c.name}</strong><small>{c.perk}</small></div>
              <div className="store-card-foot">
                {owned ? <span className="store-price">{active ? 'Active' : 'Select'}</span> : <span className="store-price">{c.cost} sparks</span>}
                {owned ? (active ? <Check size={16} /> : <ChevronRight size={16} />) : (affordable ? <ChevronRight size={16} /> : <Lock size={14} />)}
              </div>
            </button>
          );
        })}</div><div className="wallet-sparks"><Sparkles size={18} /> <strong>{sparkBalance.toLocaleString()}</strong> sparks available</div></div></div>}

      {showStore && <div className="modal-backdrop" onClick={() => setShowStore(false)}><div className="store-modal" onClick={(event) => event.stopPropagation()}><button className="modal-close" onClick={() => setShowStore(false)}><X size={17} /></button><p className="eyebrow">STORE / SPARK PACKS</p><h2>Fuel your field.</h2><p className="store-subtitle">Sparks power drops, streaks, and skill runs. Secure checkout via Stripe.</p>{checkoutError && <div className="checkout-error">{checkoutError}</div>}<div className="store-grid">{products.map((product) => <button className="store-card" key={product.id} onClick={() => handleBuy(product)} disabled={checkoutLoadingId === product.id}><div className="store-card-top"><Sparkles size={18} /><span>{product.sparks.toLocaleString()} sparks</span></div><div className="store-card-body"><strong>{product.name}</strong><small>{product.tagline}</small></div><div className="store-card-foot"><span className="store-price">${(product.price_cents / 100).toFixed(2)}</span>{checkoutLoadingId === product.id ? <Loader2 size={16} className="spin" /> : <ChevronRight size={16} />}</div></button>)}</div><div className="store-trust"><ShieldCheck size={15} /><span>Payments secured by Stripe. Sparks credited after confirmation.</span></div></div></div>}

      {dailyBonus && <div className="checkout-toast" onClick={() => setDailyBonus(null)}><Sparkles size={18} /><span>Daily bonus +{dailyBonus.amount} sparks · {dailyBonus.streak}-day streak{dailyBonus.streak < 7 ? ' (come back tomorrow for more)' : ''}</span></div>}
      {drops && <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={() => setDrops(null)}><div className="store-modal" onClick={(e) => e.stopPropagation()}><h2>Sponsored drops</h2><p className="store-subtitle">Players get the bonus (cash-eligible) when they check in at the business. Charge the business more than bonus × expected visits.</p><div style={{ display: 'grid', gap: 8 }}><input style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 }} placeholder="Business name" value={dropForm.name} onChange={(e) => setDropForm({ ...dropForm, name: e.target.value })} maxLength={40} /><div style={{ display: 'flex', gap: 8 }}><input style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 }} placeholder="lat, lng (paste from Google Maps)" value={dropForm.coords} onChange={(e) => setDropForm({ ...dropForm, coords: e.target.value })} /><button onClick={useMyCoords}>Here</button></div><div style={{ display: 'flex', gap: 8 }}><label style={{ fontSize: 11, flex: 1 }}>Bonus sparks<input style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 }} type="number" min="1" max="50" value={dropForm.bonus} onChange={(e) => setDropForm({ ...dropForm, bonus: e.target.value })} /></label><label style={{ fontSize: 11, flex: 1 }}>Days<input style={{ width: '100%', boxSizing: 'border-box' as const, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 }} type="number" min="1" max="365" value={dropForm.days} onChange={(e) => setDropForm({ ...dropForm, days: e.target.value })} /></label></div><button className="primary-button" onClick={createDrop}>Place drop</button></div><div style={{ display: 'grid', gap: 8, marginTop: 14 }}>{drops.length === 0 && <span style={{ fontSize: 12, opacity: .7 }}>No active drops.</span>}{drops.map((d) => <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, borderBottom: '1px solid #2b3a40', paddingBottom: 6 }}><span>⭐ <b>{d.business_name}</b> · +{d.bonus}</span><button onClick={() => endDrop(d.id)}>End</button></div>)}</div><button style={{ marginTop: 16 }} onClick={() => setDrops(null)}>Close</button></div></div>}
      {payouts && <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={() => setPayouts(null)}><div className="store-modal" onClick={(e) => e.stopPropagation()}><h2>Payout requests</h2><p className="store-subtitle">{payouts.filter((p) => p.status === 'pending').length} waiting · ${(payouts.filter((p) => p.status === 'pending').reduce((a, p) => a + p.amount_cents, 0) / 100).toFixed(2)} owed</p><div style={{ display: 'grid', gap: 10 }}>{payouts.length === 0 && <span style={{ fontSize: 12, opacity: .7 }}>No requests yet.</span>}{payouts.map((p) => <div key={p.id} style={{ display: 'grid', gap: 4, fontSize: 12, borderBottom: '1px solid #2b3a40', paddingBottom: 8 }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>${(p.amount_cents / 100).toFixed(2)} · {p.payout_method === 'paypal' ? 'PayPal' : 'Cash App'}</b><span className={`withdraw-status-badge ${p.status}`}>{p.status}</span></div><span style={{ userSelect: 'all' }}>{p.payout_handle || 'no handle given'}</span><span style={{ opacity: .7 }}>{p.username ? p.username + ' · ' : ''}{p.email} · {new Date(p.created_at).toLocaleDateString()}</span>{p.status === 'pending' && <div style={{ display: 'flex', gap: 8 }}><button className="primary-button" onClick={() => setPayout(p.id, 'paid')}>Mark paid</button><button onClick={() => setPayout(p.id, 'rejected')}>Reject + refund</button></div>}</div>)}</div><button style={{ marginTop: 16 }} onClick={() => setPayouts(null)}>Close</button></div></div>}
      {showAdminLand && isAdmin && <AdminLand onClose={() => setShowAdminLand(false)} />}
      {showBounty && isAdmin && <GoldenBountyAdmin onClose={() => setShowBounty(false)} />}
      {signups && <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={() => setSignups(null)}><div className="store-modal" onClick={(e) => e.stopPropagation()}><h2>Players · {signups.length}</h2><p className="store-subtitle">{signups.filter((u) => Date.now() - new Date(u.joined).getTime() < 86400000).length} joined in the last 24 h</p><div style={{ display: 'grid', gap: 8 }}>{signups.map((u) => <div key={u.email + u.joined} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12, borderBottom: '1px solid #2b3a40', paddingBottom: 6 }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.username ? <b>{u.username} </b> : null}{u.email}</span><span style={{ opacity: .7, whiteSpace: 'nowrap' }}>{new Date(u.joined).toLocaleDateString()}</span></div>)}</div><button style={{ marginTop: 16 }} onClick={() => setSignups(null)}>Close</button></div></div>}
      {showChest && <ChestOverlay onClaim={async () => { const ok = await claimChest(playerId); if (ok) { refreshWallet(); setTimeout(() => mascotCheer('chest'), 900); } return ok; }} onClose={() => setShowChest(false)} />}
      {progress.pendingLevelUp && !showChest && !showGame && !showTemple && !showFloppy && !showSplash && !showBrawl && !showSling && !showHighway && !showGrow && !showNYC && !showMancala && !showDrunk && !showLiveMap && <LevelUpOverlay level={progress.pendingLevelUp} rewardLevel={nextLevelReward} onClaim={async () => { if (!nextLevelReward) return false; const ok = await claimLevelReward(playerId, nextLevelReward); if (ok) refreshWallet(); return ok; }} onClose={dismissLevelUp} />}
      {showSettings && <SettingsSheet theme={theme} onTheme={setTheme} ambientOn={ambientOn} onToggleAmbient={toggleAmbient} onClose={() => setShowSettings(false)} />}
      {pushForm && <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={() => setPushForm(null)}><div className="store-modal" onClick={(e) => e.stopPropagation()} style={{ display: 'grid', gap: 10 }}><h2>Send push</h2><p className="store-subtitle">Goes to every device that turned on this category.</p><label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Category<select value={pushForm.category} onChange={(e) => setPushForm({ ...pushForm, category: e.target.value as keyof PushPrefs })} style={{ padding: 10, borderRadius: 10, background: '#10181d', color: '#e6eee9', border: '1px solid #34444a' }}>{PUSH_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label><label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Title<input value={pushForm.title} maxLength={80} onChange={(e) => setPushForm({ ...pushForm, title: e.target.value })} placeholder="New quests are live ⚡" style={{ padding: 10, borderRadius: 10, background: '#10181d', color: '#e6eee9', border: '1px solid #34444a' }} /></label><label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Message<textarea value={pushForm.body} maxLength={240} rows={3} onChange={(e) => setPushForm({ ...pushForm, body: e.target.value })} placeholder="3 fresh quests and a bonus chest are waiting." style={{ padding: 10, borderRadius: 10, background: '#10181d', color: '#e6eee9', border: '1px solid #34444a', resize: 'vertical' }} /></label><label style={{ display: 'grid', gap: 4, fontSize: 12 }}>Open path (optional)<input value={pushForm.url} maxLength={200} onChange={(e) => setPushForm({ ...pushForm, url: e.target.value })} placeholder="/" style={{ padding: 10, borderRadius: 10, background: '#10181d', color: '#e6eee9', border: '1px solid #34444a' }} /></label>{pushStatus && <span style={{ fontSize: 12, opacity: .85 }}>{pushStatus}</span>}<div style={{ display: 'flex', gap: 8 }}><button className="primary-button" onClick={submitPush} disabled={pushSending}>{pushSending ? <Loader2 className="spin" size={15} /> : 'Send push'}</button><button onClick={() => setPushForm(null)}>Close</button></div></div></div>}
      {showChat && session && <OzoneChat initialTab={chatTab} userId={session.user.id} context={{ username, level: progress.level, sparks: sparkBalance, questsLeft: quests.filter((q) => !q.done).length, isSubscriber: !!isSubscriber }} onClose={() => setShowChat(false)} />}
      <OzoneMascot onChat={() => openChat()} level={progress.level} username={username} questsLeft={quests.filter((q) => !q.done).length} readyToClaim={quests.filter((q) => q.done && !q.claimed).length} suppressed={showGrow || showTalk || showChat || showGame || showSplash || showBrawl || showSling || showHighway || showMancala || showDrunk || showNYC || showTemple || showFloppy || showWalk || showLiveMap || showMenu || showNotifications || showChest || !!progress.pendingLevelUp || !!selectedPoint || showStore || showCharacters || showInvite || showFriends || activeTab !== 'explore' || !!payouts || !!signups || !!drops || !!pushForm} />
      {session && <NycoRadio signedIn={!!session} playerId={playerId} isAdmin={isAdmin} onWalletUpdate={refreshWallet} />}
      {checkoutSuccess && <div className="checkout-toast" onClick={() => setCheckoutSuccess(false)}><CheckCircle2 size={18} /><span>Payment received — sparks credited to your wallet.</span></div>}
    </main>
  );
}

export default App;