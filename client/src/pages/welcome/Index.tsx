import { ArrowRight, ChartNoAxesCombined, Target, Radar } from "lucide-react";
import { Link } from "react-router-dom";
import { routes } from "@/routes/manifest";
import { isDemoMode } from "@/lib/api";
import PublicShell from "@/components/PublicShell";
import IncidentExample from "./IncidentExample";

const workflow = [
  {
    icon: Target,
    title: "Define success",
    text: "Set a 30-day success rate and choose what percentage of requests should finish within 500 ms.",
  },
  {
    icon: ChartNoAxesCombined,
    title: "Compare services",
    text: "See actual performance alongside each service’s targets and check how much error budget remains.",
  },
  {
    icon: Radar,
    title: "Respond to incidents",
    text: "Follow burn alerts into the incident timeline, investigate errors and track recovery.",
  },
];

export default function Welcome() {
  const signedIn = !isDemoMode && !!sessionStorage.getItem("access_token");
  const destination =
    signedIn || isDemoMode ? routes.dashboard.path : routes.login.path;
  return (
    <PublicShell
      navigation={
        <>
          <a
            href="#workflow"
            className="hidden sm:inline text-sm hover:text-primary"
          >
            How it works
          </a>
          <Link to={destination} className="button button-outline">
            {signedIn ? "Dashboard" : isDemoMode ? "Demo" : "Sign in"}
            <ArrowRight size={15} />
          </Link>
        </>
      }
    >
      <div className="w-full mx-auto max-w-7xl px-4 sm:px-8 py-12 sm:py-20 lg:py-24 grid gap-10 lg:grid-cols-2 lg:gap-16 items-center">
        <div className="max-w-xl">
          <p className="flex items-center gap-3 text-xs font-mono font-medium tracking-widest uppercase text-primary">
            <span className="w-8 border-t-2 border-current" />
            Application reliability
          </p>
          <h1 className="mt-6 text-[min(11.8vw,3rem)] sm:text-6xl xl:text-6xl tracking-tighter font-semibold leading-[1.04]">
            Know which services
            <br />
            <span className="text-primary">meet their SLOs.</span>
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-8 text-neutral-foreground">
            Set service level objectives for request success and latency. Track
            each service’s error budget and get alerted when it burns too
            quickly.
          </p>
          <div className="mt-8 flex items-center gap-3 flex-wrap">
            <Link to={destination} className="button button-primary button-lg">
              {signedIn
                ? "Open dashboard"
                : isDemoMode
                  ? "Explore demo"
                  : "Sign in to console"}
              <ArrowRight size={17} />
            </Link>
            <a href="#example" className="button button-ghost lg:hidden">
              See example
            </a>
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
              <p className="mt-2 text-sm leading-6 text-neutral-foreground">
                {text}
              </p>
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
