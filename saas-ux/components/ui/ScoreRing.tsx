// components/ui/ScoreRing.tsx
//
// The round score counter used on the category scores card, shared so every
// card shows scores the same way.

const RADIUS = 22;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS; // ≈ 138.2

interface ScoreRingProps {
  /** 0 to 100. */
  score: number;
  /** Any CSS colour, e.g. var(--category-wordpress). */
  color: string;
  /** Width and height in pixels. */
  size?: number;
  className?: string;
  /** Tailwind classes for the number in the middle. */
  labelClassName?: string;
}

export function ScoreRing({ score, color, size = 56, className = "", labelClassName = "text-[11px]" }: ScoreRingProps) {
  const clamped = Math.max(0, Math.min(100, score));
  const dash = (clamped / 100) * CIRCUMFERENCE;
  return (
    <div className={`relative shrink-0 ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" viewBox="0 0 56 56" aria-hidden="true">
        <circle cx="28" cy="28" r={RADIUS} stroke="var(--border-default)" strokeWidth="5" fill="none" />
        <circle
          cx="28"
          cy="28"
          r={RADIUS}
          stroke={color}
          strokeWidth="5"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${CIRCUMFERENCE}`}
          style={{ transition: "stroke-dasharray 0.5s ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={`${labelClassName} font-bold leading-none`} style={{ color }}>
          {score}
        </span>
      </div>
    </div>
  );
}
