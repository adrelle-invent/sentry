function Block({ size }: { size: string }) {
  return <div className={`rounded-md bg-foreground/10 ${size}`} />;
}

export default function Loading({
  label,
  variant = "rows",
}: {
  label: string;
  variant?:
    | "welcome"
    | "auth"
    | "page"
    | "session"
    | "overview"
    | "metrics"
    | "rows"
    | "inline";
}) {
  const page = variant === "page" || variant === "session";
  const metrics = page || variant === "metrics" || variant === "overview";
  return (
    <div
      role="status"
      className={variant === "session" ? "p-6 mx-auto max-w-7xl" : ""}
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-5 motion-safe:animate-pulse">
        {variant === "welcome" && (
          <div className="mx-auto max-w-6xl px-4 py-12 space-y-6">
            <Block size="h-4 w-48 mx-auto" />
            <Block size="h-28 w-full max-w-xl mx-auto" />
            <Block size="h-16 w-4/5 max-w-lg mx-auto" />
            <Block size="h-10 w-64 mx-auto" />
            <Block size="h-96 w-full" />
          </div>
        )}
        {variant === "auth" && (
          <div className="mx-auto max-w-md p-6 mt-24 space-y-5">
            <Block size="h-7 w-1/2" />
            <Block size="h-10 w-full" />
            <Block size="h-10 w-full" />
            <Block size="h-10 w-full" />
          </div>
        )}
        {page && (
          <div className="space-y-2">
            <Block size="h-7 w-44" />
            <Block size="h-4 w-2/5" />
          </div>
        )}
        {metrics && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="card p-4 gap-3">
                <Block size="h-4 w-2/3" />
                <Block size="h-6 w-1/3" />
                <Block size="h-3 w-1/2" />
              </div>
            ))}
          </div>
        )}
        {variant === "overview" && (
          <div className="grid gap-4 lg:grid-cols-2">
            {[0, 1].map(i => (
              <div key={i} className="card gap-4 p-4">
                <Block size="h-4 w-40" />
                <Block size="h-36 w-full" />
              </div>
            ))}
          </div>
        )}
        {variant !== "metrics" &&
          variant !== "welcome" &&
          variant !== "auth" && (
            <div
              className={
                variant === "inline" ? "divide-y" : "card px-5 divide-y"
              }
            >
              {Array.from({ length: variant === "inline" ? 3 : 5 }, (_, i) => (
                <div key={i} className="flex items-center gap-4 py-4">
                  <Block size="size-8 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <Block size={i % 2 ? "w-2/5 h-3" : "w-1/3 h-3"} />
                    <Block size="h-3 w-3/5" />
                  </div>
                  <Block size="w-16 h-5" />
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
