import { UtensilsCrossed } from 'lucide-react';

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
      <span className="grid size-8 place-items-center rounded-xl bg-brand-600 text-white">
        <UtensilsCrossed className="size-4" aria-hidden />
      </span>
      <span>
        Twiggy <span className="text-brand-600">Genie</span>
      </span>
    </span>
  );
}
