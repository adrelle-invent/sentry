import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type Service } from "@/lib/api";

export default function ServiceFilter() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("service_id") ?? "";
  const [services, setServices] = useState<Service[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    api.listServices().then(
      (items) => { if (active) setServices(items); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, []);

  return (
    <select
      aria-label="Service"
      className="form-select min-w-0 max-w-full truncate"
      value={selected}
      onChange={(event) => {
        const next = new URLSearchParams(params);
        next.delete("id");
        if (event.target.value) next.set("service_id", event.target.value);
        else next.delete("service_id");
        setParams(next);
      }}
    >
      <option value="">All services</option>
      {selected && !services?.some((s) => s.id === selected) && (
        <option value={selected}>
          {services || failed ? "Unavailable service" : "Loading service…"}
        </option>
      )}
      {services?.map((s) => (
        <option key={s.id} value={s.id}>{s.name} · {s.environment}</option>
      ))}
      {failed && <option disabled>Could not load services</option>}
    </select>
  );
}
