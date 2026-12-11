import { cn } from "@/lib/utils";

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("h-8 w-8", className)} aria-hidden="true">
      <rect width="32" height="32" rx="10" className="fill-accent" />
      <circle cx="11" cy="16" r="2.1" className="fill-elevated" />
      <circle cx="22" cy="10" r="2.1" className="fill-elevated" />
      <circle cx="22" cy="22" r="2.1" className="fill-elevated" />
      <path
        d="M13 16H20M13 16 20.4 11.2M13 16 20.4 20.8"
        fill="none"
        strokeWidth="1.5"
        className="stroke-elevated"
      />
    </svg>
  );
}
