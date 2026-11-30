import Image from "next/image";
import { ArrowRight, BookOpen } from "lucide-react";
import { InstallCommand } from "./install-command";

export function PluginsCta() {
  return (
    <section className="pt-10 pb-20 sm:pt-16 md:pb-28 px-4 sm:px-6">
      <div className="mx-auto max-w-6xl px-0 sm:px-6">
        <div className="relative">
          <div
            aria-hidden
            className="absolute -top-px -left-px w-40 h-24 rounded-2xl"
            style={{
              background:
                "radial-gradient(ellipse at top left, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.15) 35%, transparent 65%)",
            }}
          />
          <div
            aria-hidden
            className="absolute -bottom-px -right-px w-40 h-24 rounded-2xl"
            style={{
              background:
                "radial-gradient(ellipse at bottom right, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0.1) 35%, transparent 65%)",
            }}
          />

          <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-surface/40 px-6 py-12 sm:px-12 sm:py-16 backdrop-blur-md text-center">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  "radial-gradient(700px 260px at 50% 0%, rgba(232,97,60,0.18), transparent 70%)",
              }}
            />
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-dots opacity-40 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />

            <div className="relative mx-auto flex max-w-2xl flex-col items-center">
              <div className="relative mb-6 flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-surface/80">
                <div aria-hidden className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-transparent" />
                <Image
                  src="/sign.png"
                  alt="MemContext"
                  width={32}
                  height={32}
                  className="relative z-10 h-8 w-8"
                />
              </div>

              <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-[1.1] text-balance">
                Give every agent the same memory.
              </h2>
              <p className="mt-4 text-sm sm:text-base text-foreground-muted max-w-lg">
                Free to start. One install, one sign-in, and your next chat
                already knows where you left off.
              </p>

              <div className="mt-8 flex w-full justify-center">
                <InstallCommand />
              </div>

              <div className="mt-8 flex flex-col sm:flex-row items-center gap-3">
                <a
                  href="https://app.memcontext.in"
                  className="relative group inline-block"
                >
                  <div
                    aria-hidden
                    className="absolute -top-px -left-px w-12 h-6 rounded-xl blur-[0.5px] opacity-80 group-hover:opacity-100 transition-opacity"
                    style={{
                      background:
                        "radial-gradient(ellipse at top left, rgba(255,255,255,0.6) 0%, rgba(255,255,255,0.25) 40%, transparent 70%)",
                    }}
                  />
                  <div
                    className="relative px-6 py-3 rounded-xl flex items-center justify-center gap-2 overflow-hidden transition-all group-hover:scale-[1.02] whitespace-nowrap"
                    style={{
                      background:
                        "linear-gradient(135deg, rgba(232, 97, 60, 0.9) 0%, rgba(201, 78, 46, 0.8) 100%)",
                    }}
                  >
                    <div
                      aria-hidden
                      className="absolute top-0 left-0 right-0 h-px"
                      style={{
                        background:
                          "linear-gradient(90deg, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0.2) 50%, transparent 100%)",
                      }}
                    />
                    <span className="font-display font-semibold text-sm sm:text-base text-white relative z-10">
                      Get a free account
                    </span>
                    <ArrowRight className="w-4 h-4 text-white relative z-10 transition-transform group-hover:translate-x-1" aria-hidden />
                  </div>
                </a>

                <a
                  href="https://docs.memcontext.in/guides/plugins"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group relative"
                >
                  <div className="relative flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-surface/60 backdrop-blur-sm border border-white/[0.08] transition-all group-hover:border-white/15 group-hover:bg-surface/80">
                    <BookOpen className="w-4 h-4 text-foreground-muted group-hover:text-foreground transition-colors" aria-hidden />
                    <span className="text-sm sm:text-base font-display font-semibold text-foreground">
                      Read the plugin docs
                    </span>
                  </div>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
