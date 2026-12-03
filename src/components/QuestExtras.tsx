import { useState } from 'react';
import { ChevronRight, Egg, Puzzle } from 'lucide-react';
import Hatchery, { toAppRoot } from '@/components/Hatchery';
import RiddleHunt from '@/components/RiddleHunt';

// Quest board entries for 🥚 Hatchery and 🧩 Riddle Hunt. Owns its own open state so App.tsx only renders this one line.
export default function QuestExtras({ playerId, onWalletUpdate }: { playerId?: string; onWalletUpdate?: () => void }) {
  const [open, setOpen] = useState<'hatch' | 'riddle' | null>(null);
  return (
    <>
      <button className="large-quest hx-quest" onClick={() => setOpen('hatch')}><span className="large-quest-icon"><Egg size={21} /></span><span><strong>🥚 Hatchery</strong><small>Free daily egg · check in to hatch rare buddy looks</small></span><span className="large-reward">New</span><ChevronRight size={17} /></button>
      <button className="large-quest rx-quest" onClick={() => setOpen('riddle')}><span className="large-quest-icon"><Puzzle size={21} /></span><span><strong>🧩 Riddle Hunt</strong><small>Ozone hides a riddle at a real spot near you</small></span><span className="large-reward">Up to 40</span><ChevronRight size={17} /></button>
      {open === 'hatch' && toAppRoot(<Hatchery onClose={() => setOpen(null)} />)}
      {open === 'riddle' && toAppRoot(<RiddleHunt playerId={playerId} onWalletUpdate={onWalletUpdate} onClose={() => setOpen(null)} />)}
    </>
  );
}
