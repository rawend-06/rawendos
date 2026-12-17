import { cn } from '@/lib/cn';
import { passwordStrength } from './password-strength';

const colors = ['', 'bg-danger', 'bg-warning', 'bg-accent', 'bg-success'];

export function PasswordMeter({ password }: { password: string }) {
  const { score, label } = passwordStrength(password);
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="grid flex-1 grid-cols-4 gap-1.5">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-1.5 overflow-hidden rounded-full bg-sunken">
            <div
              className={cn('h-full rounded-full transition-[width,background-color] duration-300 ease-out-soft', colors[score])}
              style={{ width: score >= i ? '100%' : '0%' }}
            />
          </div>
        ))}
      </div>
      <span className="w-12 text-right text-xs text-muted">{label}</span>
    </div>
  );
}
