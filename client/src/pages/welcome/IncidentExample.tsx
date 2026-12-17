import { useState } from "react";
import { CircleCheck, History, Siren } from "lucide-react";

const stages = [
  {
    label: "Detect",
    icon: Siren,
    time: "09:14",
    title: "Error budget burning at 18×",
    text: "Checkout failed on 1.8% of requests, crossing the critical threshold in both the 5-minute and 1-hour windows.",
    x: 210,
  },
  {
    label: "Investigate",
    icon: History,
    time: "09:22",
    title: "Checkout timeouts are driving failures",
    text: "Failed requests share a database timeout. The team finds a connection leak in cancelled payments.",
    x: 285,
  },
  {
    label: "Recover",
    icon: CircleCheck,
    time: "09:40",
    title: "Five healthy checks in a row",
    text: "After the team restored connection cleanup, the burn rate stayed below both thresholds and the incident closed.",
    x: 460,
  },
];

export default function IncidentExample() {
  const [index, setIndex] = useState(0);
  const stage = stages[index];
  const line =
    "M0 138 L14 135 25 137 42 131 60 134 79 129 88 135 109 130 120 135 136 127 146 133 156 121 162 111 170 117 185 56 195 75 210 31 220 44 237 26 248 45 259 29 275 50 285 39 302 65 315 55 328 85 335 73 345 92 358 81 370 111 380 116 390 130 408 128 422 135 433 131 450 134 460 132 480 134";
  return (
    <section
      id="example"
      aria-label="Interactive incident example"
      className="card min-w-0 shadow-lg scroll-mt-5"
    >
      <div className="flex items-center justify-between gap-2 border-b px-5 py-4">
        <span className="font-semibold tracking-tight">
          checkout-api{" "}
          <span className="block text-xs font-normal text-neutral-foreground">
            99.9% success SLO · 30 days
          </span>
        </span>
        <span className="badge badge-neutral">Sample incident</span>
      </div>
      <div className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="text-neutral-foreground">
            Error budget burn · 5 min
          </span>
          <span
            className={
              index === 2 ? "badge badge-success" : "badge badge-danger"
            }
          >
            {index === 2 ? "Recovered" : "Critical"}
          </span>
        </div>
        <svg
          role="img"
          aria-label="Burn rate rises past 14.4 times the budget and returns to normal by 09:40"
          viewBox="0 0 480 162"
          className="w-full text-primary"
        >
          <defs>
            <linearGradient id="burn-fill" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".24" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[18, 94, 132].map((y) => (
            <path key={y} d={`M0 ${y}h480`} stroke="var(--border)" />
          ))}
          <path d="M0 54h480" stroke="var(--danger)" strokeDasharray="5 5" />
          <text x="1" y="46" fontSize="15" fill="var(--danger)">
            14.4× critical
          </text>
          <path d={line + " V145 H0 Z"} fill="url(#burn-fill)" />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path
            d={`M${stage.x} 8 V145`}
            stroke="currentColor"
            strokeDasharray="3 4"
          />
          <circle
            cx={stage.x}
            cy={[31, 39, 132][index]}
            r="5"
            fill="currentColor"
            stroke="var(--card)"
            strokeWidth="2"
          />
          {["08:52", "09:04", "09:16", "09:28", "09:40"].map((time, i) => (
            <text
              key={time}
              x={i * 109}
              y="161"
              fontSize="14"
              fill="var(--neutral-foreground)"
            >
              {time}
            </text>
          ))}
        </svg>
        <div
          className="grid grid-cols-3 gap-1 border-b pb-3"
          role="group"
          aria-label="Incident stage"
        >
          {stages.map(({ label, icon: Icon }, i) => (
            <button
              key={label}
              aria-pressed={i === index}
              className={`button min-h-9 px-1 text-xs ${i === index ? "button-accent" : "button-ghost"}`}
              onClick={() => setIndex(i)}
            >
              <Icon size={14} className="hidden sm:block" />
              {label}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="min-h-26 pt-1">
          <h3 className="font-semibold text-sm">
            <span className="font-mono text-primary mr-2">{stage.time}</span>
            {stage.title}
          </h3>
          <p className="mt-2 text-sm leading-6 text-neutral-foreground">
            {stage.text}
          </p>
        </div>
      </div>
    </section>
  );
}
