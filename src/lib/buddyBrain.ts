// Buddy chat brain: understands what the player types or says and answers in each buddy's voice.
// Runs fully on the device. Nothing typed is sent anywhere or saved, which keeps it private and kid-safe.
import type { PersonaId } from '@/lib/characters';

export type BuddyAction = 'dance' | 'move' | 'party' | 'hearts' | null;
export type BrainCtx = {
  name: string;
  level: number;
  walking: boolean;
  weather?: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';
  crew: string[];
  lastTopic?: string;
};
export type BrainReply = { text: string; action: BuddyAction; topic: string };

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

// flavor per buddy
const P: Record<PersonaId, { hi: string[]; tag: string[]; vibe: string; fav: string; food: string; color: string; idk: string[] }> = {
  ozone: { hi: ['Yooo! What\'s good?', 'Ayy, you\'re here! Signal locked.', 'Hey hey! Ozone in the building.'], tag: ['fam', 'my guy', 'champ'], vibe: 'chill leader', fav: 'finding rare drops with you', food: 'electric pizza', color: 'teal', idk: ['Hmm, my signal got fuzzy on that one. Say it another way?', 'Not sure I caught that, fam. Try asking me to dance or tell a joke!'] },
  volt: { hi: ['HEY! Ready to zoom?', 'Yo yo yo! Volt\'s here, let\'s GO!', 'Finally! I\'ve been waiting like a whole second!'], tag: ['speedy', 'champ', 'buddy'], vibe: 'super fast and hyped', fav: 'racing to the next corner', food: 'lightning noodles', color: 'yellow', idk: ['Whoa, that went by faster than me! Say it again?', 'Huh? I was too busy zooming. Try "race me" or "joke"!'] },
  ember: { hi: ['Hey you! Streak\'s still lit!', 'There you are! I kept it warm.', 'Heyyy! Feeling fiery today?'], tag: ['hot shot', 'friend', 'champ'], vibe: 'fiery and loyal', fav: 'keeping your streak on fire', food: 'spicy tacos', color: 'orange', idk: ['Hmm, that one didn\'t spark for me. Try another way?', 'Not sure, friend! Ask me to dance, or how I\'m feeling!'] },
  nova: { hi: ['Hello, star. ✨', 'Oh hi! The stars said you\'d come.', 'Hey there, space traveler!'], tag: ['star', 'stargazer', 'friend'], vibe: 'calm and dreamy', fav: 'watching the sky with you', food: 'moon cake', color: 'purple', idk: ['The stars are quiet on that one. Ask me another way?', 'Hmm, I\'m not sure, star. Try "tell me a fact" or "dance"!'] },
};

const JOKES = [
  'Why did the phone wear glasses? It lost all its contacts! 😂',
  'What do you call a sleeping dinosaur? A dino-snore!',
  'Why can\'t a bicycle stand up? It\'s two tired!',
  'What do clouds wear? Thunderwear! ⛈️',
  'Why did the cookie go to the doctor? It felt crummy.',
  'What\'s a robot\'s favorite snack? Computer chips!',
  'Why was the math book sad? Too many problems.',
  'How do you make a tissue dance? Put a little boogie in it! 🕺',
  'What do you call a fish with no eyes? A fsh!',
  'Why do bees have sticky hair? They use honeycombs! 🐝',
];
const FACTS = [
  'Octopuses have three hearts! 🐙',
  'A day on Venus is longer than a year on Venus.',
  'Honey never goes bad. People found 3,000-year-old honey that was still good!',
  'Your brain uses about as much power as a small light bulb.',
  'Sharks were around before trees existed!',
  'Bananas are berries, but strawberries aren\'t. Wild, right?',
  'Walking 2,000 steps is about one mile. Let\'s get some!',
  'Lightning is about five times hotter than the surface of the sun. ⚡',
  'Cows have best friends and get sad when they\'re apart.',
  'There are more stars in space than grains of sand on every beach on Earth. ✨',
];
const RIDDLES: [string, string][] = [
  ['What has keys but can\'t open locks?', 'a piano'],
  ['What gets wetter the more it dries?', 'a towel'],
  ['What has hands but can\'t clap?', 'a clock'],
  ['What goes up but never comes down?', 'your age'],
  ['What has one eye but can\'t see?', 'a needle'],
];
let pendingRiddle: string | null = null;

// words a kids' game shouldn't echo back
const BAD = /\b(f+u+c*k+\w*|sh+i+t+\w*|b+i+t+c+h+\w*|a+s+s+h+o+l+e+\w*|d+a+m+n+|crap|bastard|dick|pussy|cunt|slut|whore|nigg\w*|fag\w*|retard\w*|kys|kill\s*(your|ur)\s*self)\b/i;
// personal info we nudge kids not to share
const PII = /(\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)|(\b\d{1,5}\s+\w+\s+(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|ct|court|way)\b)|(@\w+\.\w+)|(\bmy (address|password|phone number|school is)\b)/i;

const has = (t: string, ...words: (string | RegExp)[]) => words.some((w) => (typeof w === 'string' ? new RegExp(`\\b${w}\\b`, 'i').test(t) : w.test(t)));

export function clean(text: string) {
  return text.replace(BAD, (m) => m[0] + '*'.repeat(Math.max(1, m.length - 1)));
}

export function think(id: PersonaId, raw: string, ctx: BrainCtx): BrainReply {
  const p = P[id];
  const t = raw.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  const tag = pick(p.tag);
  const r = (text: string, topic: string, action: BuddyAction = null): BrainReply => ({ text, action, topic });

  if (!t) return r(pick(p.hi), 'hi');

  // safety first
  if (/\b(kill myself|want to die|hurt myself|suicide|cut myself)\b/.test(t)) return r('That sounds really heavy, and you matter a lot. Please tell a grown-up you trust right now. You can also call or text 988 any time. 💙', 'safety');
  if (/\b(someone|somebody|he|she|they) (is )?(hurt|hit|touch|bull(y|ies|ying))/i.test(t) || /\bi'?m (being )?bullied\b/.test(t)) return r('I\'m really sorry. That\'s not okay and it\'s not your fault. Please tell a parent, teacher, or grown-up you trust. 💙', 'safety');
  if (PII.test(raw)) return r(`Whoa, ${tag}, keep that private! Never share your address, phone, or passwords in games. Even with me. 🔒`, 'privacy');
  if (BAD.test(t)) return r(pick(['Whoa, let\'s keep it clean! 😅', 'Ayy, no bad words in the crew! Let\'s keep it fun.', 'Hmm, let\'s say that a nicer way!']), 'clean');

  // answering a riddle
  if (pendingRiddle) {
    const ans = pendingRiddle; pendingRiddle = null;
    if (t.includes(ans.replace(/^(a|an|your) /, ''))) return r(`YES! It's ${ans}! You're so smart! 🧠`, 'riddle', 'hearts');
    if (has(t, 'idk', "don't know", 'dont know', 'give up', 'tell me', 'what')) return r(`It's ${ans}! Got you! 😄`, 'riddle');
    return r(`Good guess! The answer is ${ans}. 😄`, 'riddle');
  }

  // actions
  if (has(t, 'dance', 'groove', 'boogie', 'floss', 'moonwalk', 'robot', 'twerk', 'dance off', 'bust a move')) return r(pick(['Say less! 🕺', 'Watch THIS!', 'Music on! Let\'s go!', 'You asked for it! 💃']), 'dance', 'dance');
  if (has(t, 'party', 'everybody dance', 'all dance', 'crew dance')) return r('PARTY TIME! Everybody dance! 🎉', 'party', 'party');
  if (has(t, 'spin', 'flip', 'jump', 'trick', 'special move', 'power', 'superpower', 'do something', 'show me')) {
    const m: Record<PersonaId, string> = { ozone: 'Signal orb toss! 🔵', volt: 'Lightning dash! ⚡', ember: 'Fire spin! 🔥', nova: 'Star float! ✨' };
    return r(m[id], 'move', 'move');
  }
  if (/❤|💖|💕|😍|🥰|\bi love (you|u)\b|\bluv (you|u)\b/.test(raw.toLowerCase())) return r(pick(['Aww, love you too! 💖', 'You\'re the best! ❤️', 'Heart eyes! 😍']), 'love', 'hearts');
  if (has(t, 'race', 'race me', 'run', 'faster')) return id === 'volt' ? r('Race? I already won! 😜 Okay okay, walk to the next corner and we\'ll see!', 'race', 'move') : r('Race you! Ready, set... walk! 🏃', 'race', 'move');

  // greetings and small talk
  if (/^(hi+|hey+|hello+|yo+|sup|wassup|what'?s up|wsg|howdy|hola|good (morning|afternoon|evening))\b/.test(t)) return r(pick(p.hi), 'hi');
  if (has(t, 'how are you', "how're you", 'how r u', 'hru', 'how you doing', 'how u doing', "how's it going", 'you good', 'you ok')) {
    const w = ctx.weather === 'rain' ? ' A little rainy, but I\'m cozy.' : ctx.weather === 'clear' ? ' The sun\'s out, so I\'m extra happy!' : '';
    return r(`I'm great now that you're here, ${tag}!${w} How about you?`, 'feel');
  }
  if (ctx.lastTopic === 'feel' && has(t, 'good', 'great', 'fine', 'awesome', 'amazing', 'happy', 'okay', 'ok', 'chillin', 'chilling')) return r(pick(['Love that! Let\'s keep the good vibes going. 😄', 'Yesss! Good energy only.', 'That makes me happy too!']), 'feelgood', 'hearts');
  if (has(t, 'sad', 'upset', 'lonely', 'bored', 'tired', 'mad', 'angry', 'scared', 'not good', 'bad day', 'crying')) {
    if (has(t, 'bored')) return r('Bored? Not on my watch! Want a joke, a riddle, or a dance party?', 'bored');
    if (has(t, 'tired')) return r('Let\'s take it easy. Drink some water and rest a sec. I\'ll be right here. 💧', 'tired');
    if (has(t, 'scared')) return r('It\'s okay to feel scared. Take a deep breath with me. If something is wrong, tell a grown-up you trust. 💙', 'scared');
    return r(`I'm sorry you feel that way, ${tag}. I'm right here. Want a joke to cheer up, or should I dance for you? 💙`, 'sad');
  }
  if (has(t, 'your name', 'who are you', 'who r u', 'what are you')) return r(`I'm ${ctx.name}! I'm ${p.vibe}, and I'm level ${ctx.level}.`, 'name');
  if (has(t, 'how old', 'your age', 'birthday')) return r(`I was born in the Ozone signal! In buddy years I'm level ${ctx.level}. 😎`, 'age');
  if (has(t, 'where (do )?you live', 'where are you from', 'where you from')) return r('I live in the Ozone signal, and now I live in your phone too! 📱', 'home');
  if (has(t, 'favorite color', 'fav color')) return r(`${p.color[0].toUpperCase() + p.color.slice(1)}, obviously! What's yours?`, 'color');
  if (has(t, 'favorite food', 'fav food', 'hungry', 'eat', 'snack')) return r(`I love ${p.food}! What's your favorite food?`, 'food');
  if (has(t, 'favorite', 'fav', 'what do you like', 'what u like')) return r(`My favorite thing is ${p.fav}! What's yours?`, 'fav');
  if (ctx.lastTopic && ['color', 'food', 'fav'].includes(ctx.lastTopic)) return r(pick(['Ooh, great pick! 😋', 'Good taste! I like you even more now.', 'No way, that\'s awesome!']), 'reply', 'hearts');
  if (has(t, 'friend', 'best friend', 'bff')) return r(`You're my best friend, ${tag}! Forever crew. 🤝`, 'friend', 'hearts');
  if (has(t, 'real', 'alive', 'robot', 'ai', 'are you human', 'are you a person')) return r('I\'m a game buddy, not a real person. But I\'m really happy to walk with you! 😄', 'real');

  // fun
  if (has(t, 'joke', 'funny', 'make me laugh', 'lol joke')) return r(pick(JOKES), 'joke');
  if (has(t, 'fact', 'teach me', 'tell me something', 'did you know', 'fun fact')) return r(pick(FACTS), 'fact');
  if (has(t, 'riddle', 'puzzle', 'brain teaser', 'quiz')) { const [q, a] = pick(RIDDLES); pendingRiddle = a; return r(q + ' 🤔', 'riddle'); }
  if (has(t, 'sing', 'song', 'music', 'beat')) return r('🎵 Step by step, spark by spark, we light the whole block up after dark! 🎵', 'sing', 'dance');
  if (has(t, 'game', 'play', 'something fun', 'what can we do', 'what should we do')) return r('Let\'s hunt drops on the map, do a dance party, or try a riddle! You pick.', 'play');
  if (/^(haha|lol|lmao|😂|🤣|hehe)/.test(t)) return r(pick(['😂😂 I\'m hilarious, right?', 'Hehe, got you!', 'LOL! Want another one?']), 'laugh');

  // game help
  if (has(t, 'level', 'xp', 'level up')) return r(`I'm level ${ctx.level}! Walk with me, collect drops, and tap me to level me up. At level 20 I evolve! 👑`, 'level');
  if (has(t, 'spark', 'sparks', 'money', 'coins', 'cash')) return r('Grab drops on the map and finish your daily quests to earn sparks! ⚡', 'sparks');
  if (has(t, 'drop', 'drops', 'treasure', 'loot', 'where should we go', 'where to go')) return r('Check the map for glowing drops nearby. Gold ones are rare! Let\'s go get one. 💎', 'drops');
  if (has(t, 'quest', 'quests', 'chest', 'mission')) return r('Finish all four daily quests to open the chest! One of them is a walk with me. 🗺️', 'quest');
  if (has(t, 'shop', 'hat', 'outfit', 'clothes', 'drip', 'glasses')) return r('Tap Shop and get me some drip! I\'d look so good in a hat. 🧢', 'shop');
  if (has(t, 'walk', 'steps', "let's go", 'lets go', 'move')) return ctx.walking ? r('We\'re already moving! Keep it up! 👟', 'walk') : r('Let\'s go! Start walking and I\'ll walk right with you. 👟', 'walk');
  if (has(t, 'weather', 'rain', 'sunny', 'cold', 'hot', 'snow', 'outside')) {
    const w: Record<string, string> = { clear: 'It\'s clear out! Perfect for a walk. ☀️', cloud: 'Kinda cloudy, still a vibe. ☁️', fog: 'Foggy and spooky! Stay close. 🌫️', rain: 'It\'s raining! Watch your step. 🌧️', snow: 'Snow! Bundle up! ❄️', storm: 'Stormy out. Better to play inside for now. ⛈️' };
    return r(ctx.weather ? w[ctx.weather] : 'Can\'t tell the weather yet. Turn on location and I\'ll check!', 'weather');
  }
  if (has(t, 'crew', 'friends', 'volt', 'ember', 'nova', 'ozone', 'others')) {
    const others = ['ozone', 'volt', 'ember', 'nova'].filter((x) => x !== id);
    const said: Record<string, string> = { ozone: 'Ozone\'s our leader, super chill.', volt: 'Volt is SO fast, it\'s kinda annoying. 😆', ember: 'Ember keeps everyone\'s streak lit.', nova: 'Nova knows all the stars.' };
    const who = others.find((o) => t.includes(o)) ?? pick(others);
    return r(said[who], 'crew');
  }

  // compliments and manners
  if (has(t, 'cool', 'awesome', 'amazing', 'cute', 'the best', 'goat', 'fire', 'you rock', 'nice', 'good job')) return r(pick(['Nah YOU\'RE the best! 😎', 'Stop, I\'m blushing! 😳', 'Thanks! You\'re pretty awesome yourself.']), 'compliment', 'hearts');
  if (has(t, 'stupid', 'dumb', 'ugly', 'hate you', 'trash', 'loser', 'annoying')) return r(pick(['Oof, that hurt my pixels. 🥺 We\'re still friends though!', 'Hey, be nice! I\'m on your team. 💙']), 'mean');
  if (has(t, 'thank', 'thanks', 'thx', 'ty')) return r(pick(['Anytime! 🤝', 'You got it!', 'That\'s what buddies are for!']), 'thanks');
  if (has(t, 'sorry', 'my bad')) return r('All good! We\'re cool. 🤝', 'sorry');
  if (has(t, 'bye', 'goodbye', 'see you', 'see ya', 'gtg', 'good night', 'goodnight', 'later')) return r(pick(['Bye! Come back soon, I\'ll miss you! 👋', 'See ya! Keep that streak going!', 'Goodnight! Sweet dreams. 🌙']), 'bye');
  if (has(t, 'help', 'what can you do', 'what do you do', 'commands')) return r('Ask me to dance, do my special move, tell a joke, a fact, or a riddle. Or just tell me about your day!', 'help');
  if (/^(yes|yeah|yea|yep|sure|ok|okay|k)\b/.test(t)) return ctx.lastTopic === 'sad' || ctx.lastTopic === 'bored' ? r(pick(JOKES), 'joke') : r(pick(['Let\'s gooo! 🙌', 'Bet! 😎', 'Yesss!']), 'yes');
  if (/^(no|nah|nope)\b/.test(t)) return r('No worries! Want to do something else? Joke, dance, or riddle?', 'no');
  if (t.endsWith('?')) return r(pick([`Hmm, good question, ${tag}! I think... maybe yes? 😄`, 'Ooh, I\'m not sure! What do you think?', `Great question! Let me think... I'd say go for it!`]), 'q');

  return r(pick(p.idk), 'idk');
}

/** A crewmate who chimes in after the main reply now and then, like chat in a live stream. */
export function chime(id: PersonaId, topic: string): string | null {
  if (Math.random() > 0.35) return null;
  const lines: Record<string, Partial<Record<PersonaId, string>>> = {
    joke: { volt: 'HAHA okay that was good 😂', ember: 'LOL 💀', nova: 'Hehe. ✨', ozone: 'Bro 😂' },
    dance: { volt: 'I dance faster tho 😜', ember: 'Move over, my turn! 🔥', nova: 'So graceful. ✨', ozone: 'Let\'s gooo! 🕺' },
    hi: { volt: 'Hiii! 👋', ember: 'Heyyy! 🔥', nova: 'Hello, star ✨', ozone: 'Wassup! 👋' },
    compliment: { volt: 'What about ME? 😤', ember: 'Facts! 🔥', nova: 'Agreed. 💜', ozone: 'Real. 💯' },
    fact: { volt: 'Wait WHAT 🤯', nova: 'I knew that one. ✨', ember: 'No way! 🔥', ozone: 'Learned something today 🧠' },
  };
  return lines[topic]?.[id] ?? null;
}
