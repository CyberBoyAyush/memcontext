import {
  Header,
  Hero,
  StatsBar,
  LaunchVideo,
  Features,
  ContextVault,
  MemoryPipeline,
  UseCases,
  PluginsSection,
  HowItWorks,
  FAQ,
  FinalCTA,
  Footer,
} from "@/components";

export default function Home() {
  return (
    <>
      <Header />
      <main className="overflow-hidden ">
        <Hero />
        {/* <StatsBar /> */}
        <Features />
        <ContextVault />
        <MemoryPipeline />
        <HowItWorks />
        <UseCases />
        <PluginsSection />
        <LaunchVideo />
        <FAQ />
        <FinalCTA />
      </main>
      <Footer />
    </>
  );
}
