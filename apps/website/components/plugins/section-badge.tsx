import type { ReactNode } from "react";

export function SectionBadge({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-center mb-6">
      <div className="relative">
        <div
          aria-hidden
          className="absolute -top-px -left-px w-16 h-9 rounded-full blur-[1px]"
          style={{
            background:
              "radial-gradient(ellipse at top left, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0.2) 30%, transparent 70%)",
          }}
        />
        <div
          aria-hidden
          className="absolute -bottom-px -right-px w-16 h-9 rounded-full blur-[1px]"
          style={{
            background:
              "radial-gradient(ellipse at bottom right, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0.15) 30%, transparent 70%)",
          }}
        />
        <div aria-hidden className="absolute -inset-0.5 rounded-full border border-white/10" />
        <div className="relative inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface/95 backdrop-blur-sm overflow-hidden">
          <div aria-hidden className="absolute top-0 left-0 w-16 h-10 bg-white/5 rounded-full blur-xl -translate-x-1/3 -translate-y-1/2" />
          <div aria-hidden className="absolute bottom-0 right-0 w-16 h-10 bg-white/5 rounded-full blur-xl translate-x-1/3 translate-y-1/2" />
          <span className="relative z-10 text-xs sm:text-sm text-foreground font-medium">
            {children}
          </span>
        </div>
      </div>
    </div>
  );
}

export function SectionHeading({
  badge,
  title,
  description,
}: {
  badge: string;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <div className="text-center mb-12 sm:mb-16">
      <SectionBadge>{badge}</SectionBadge>
      <h2 className="text-3xl sm:text-4xl lg:text-5xl font-display font-bold mb-4 tracking-tight leading-[1.1] text-balance">
        {title}
      </h2>
      {description && (
        <p className="text-base sm:text-lg text-foreground-muted max-w-2xl mx-auto text-balance">
          {description}
        </p>
      )}
    </div>
  );
}
