import { ArrowRight, ChartNoAxesCombined, History, Radar } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import { isDemoMode } from "@/lib/api";
import PublicShell from "@/components/PublicShell";
import IncidentExample from "./IncidentExample";

const workflow = [
  { icon: Radar, title: "Spot a service at risk", text: "Track request success and latency against 30-day objectives. Get alerted when failures consume the error budget too quickly." },
  { icon: History, title: "Find what worked before", text: "Group recurring errors, inspect events by trace ID and compare resolution notes from similar issues in the same service." },
  { icon: ChartNoAxesCombined, title: "Review the year", text: "See which issues returned most often and how many incidents opened or recovered, even after individual events expire." },
];

export default function Welcome() {
  const signedIn = !isDemoMode && !!sessionStorage.getItem("access_token");
  const destination = signedIn || isDemoMode ? routes.dashboard.path : routes.login.path;
  return (
    <PublicShell navigation={<>
      <a href="#workflow" className="hidden sm:inline text-sm hover:text-primary">How it works</a>
      <Link to={destination} className="button button-outline">{signedIn ? "Dashboard" : isDemoMode ? "Demo" : "Sign in"}<ArrowRight size={15} /></Link>
    </>}>
      <div className="w-full mx-auto max-w-7xl px-4 sm:px-8 py-12 sm:py-20 lg:py-24 grid gap-10 lg:grid-cols-2 lg:gap-16 items-center">
        <div className="max-w-xl">
          <p className="flex items-center gap-3 text-xs font-mono font-medium tracking-widest uppercase text-primary">
            <span className="w-8 border-t-2 border-current" />Application reliability
          </p>
          <h1 className="mt-6 text-[min(11.8vw,3rem)] sm:text-6xl xl:text-7xl tracking-tighter font-semibold leading-[1.04]">
            Catch failures.<br /><span className="text-primary">Remember fixes.</span>
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-8 text-neutral-foreground">
            See when a service starts failing, trace the errors behind it and find the fix your team used last time.
          </p>
          <div className="mt-8 flex items-center gap-3 flex-wrap">
            <Link to={destination} className="button button-primary button-lg">
              {signedIn ? "Open dashboard" : isDemoMode ? "Explore demo" : "Sign in to console"}<ArrowRight size={17} />
            </Link>
            <a href="#example" className="button button-ghost lg:hidden">See example</a>
          </div>
        </div>
        <IncidentExample />
      </div>
      <section id="workflow" className="bg-card border-y flex-1">
        <div className="mx-auto max-w-7xl px-4 sm:px-8 py-12 grid gap-8 md:grid-cols-3 lg:gap-16">
          {workflow.map(({ icon: Icon, title, text }) => (
            <article key={title}>
              <Icon className="text-primary mb-4" size={24} />
              <h2 className="font-semibold text-lg tracking-tight">{title}</h2>
              <p className="mt-2 text-sm leading-6 text-neutral-foreground">{text}</p>
            </article>
          ))}
        </div>
      </section>
      <footer className="w-full mx-auto max-w-7xl px-4 sm:px-8 py-6 text-sm text-neutral-foreground flex justify-between gap-4 flex-wrap">
        <span>AD. Sentry</span>
        <span>Need access? Contact your workspace administrator.</span>
      </footer>
    </PublicShell>
  );
}
