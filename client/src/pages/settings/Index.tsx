import Account from "./Account";
import PasswordInput from "@/components/PasswordInput";
import Loading from "@/components/Loading";
import PageHeader from "@/components/PageHeader";
import { canManage, useSession } from "@/lib/session";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import {
  KeyRound,
  Server,
  Users,
  Plus,
  Copy,
  Check,
  Trash2,
  Pencil,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  api,
  type Service,
  type WorkspaceUser,
  type AccessKey,
} from "@/lib/api";

type Editor =
  | { kind: "service"; item?: Service }
  | { kind: "user"; item?: WorkspaceUser }
  | { kind: "key"; item?: AccessKey };
type Action = Editor & { remove?: boolean };
const labels = { service: "service", user: "user", key: "API key" };
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Unable to complete request.";

function Section({
  icon: Icon,
  tint,
  title,
  description,
  count,
  add,
  onAdd,
  children,
}: {
  icon: LucideIcon;
  tint: string;
  title: string;
  description: string;
  count: number;
  add: string;
  onAdd: () => void;
  children: ReactNode;
}) {
  return (
    <section className="card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-card-nested border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <span className={`icon-box ${tint}`}>
            <Icon size={18} />
          </span>
          <div className="space-y-1">
            <h2 className="card-title flex items-center gap-2">
              {title}{" "}
              <span className="badge badge-neutral badge-mono">{count}</span>
            </h2>
            <p className="card-description">{description}</p>
          </div>
        </div>
        <button className="button button-default button-sm" onClick={onAdd}>
          <Plus size={14} />
          {add}
        </button>
      </div>
      <div className="divide-y divide-border">
        {count ? (
          children
        ) : (
          <div className="flex items-center justify-center gap-3 p-7 text-sm text-neutral-foreground">
            <Icon size={18} /> No {title.toLowerCase()} yet.
          </div>
        )}
      </div>
    </section>
  );
}

function Row({
  title,
  subtitle,
  active,
  children,
  edit,
  remove,
  revoke = false,
  initials,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  children: ReactNode;
  edit?: () => void;
  remove?: () => void;
  revoke?: boolean;
  initials?: string;
}) {
  return (
    <div className="grid gap-3 px-5 py-4 items-center hover:bg-muted/40 transition-colors md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
      <div className="flex items-center gap-3 min-w-0">
        {initials && (
          <span className="icon-box rounded-full font-semibold uppercase text-xs">
            {initials}
          </span>
        )}
        <div className="min-w-0 break-words">
          <h3 className="font-semibold text-sm">{title}</h3>
          <p className="text-xs text-neutral-foreground font-mono mt-1">
            {subtitle}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {children}
      </div>
      <div>
        <span className={`badge ${active ? "badge-success" : "badge-neutral"}`}>
          <span
            className={`badge-dot ${active ? "badge-dot-success" : "badge-dot-neutral"}`}
          />
          {active ? "Active" : "Inactive"}
        </span>
      </div>
      <div className="flex items-center gap-1">
        {edit && (
          <button
            aria-label={`Edit ${title}`}
            className="button button-outline button-sm"
            onClick={edit}
          >
            <Pencil size={13} />
            {revoke ? "Edit access" : "Edit"}
          </button>
        )}
        {remove && (
          <button
            aria-label={`${revoke ? "Revoke" : "Delete"} ${title}`}
            className="button button-ghost button-sm text-danger"
            onClick={remove}
          >
            <Trash2 size={14} />
            {revoke ? "Revoke" : "Delete"}
          </button>
        )}
      </div>
    </div>
  );
}

function Fields({ editor, services }: { editor: Editor; services: Service[] }) {
  const actor = useSession();
  if (editor.kind === "key") {
    const key = editor.item;
    return (
      <>
        {!key && (
          <label className="form-group">
            <span className="form-label">Key name</span>
            <input
              className="form-input"
              name="name"
              required
              maxLength={100}
              placeholder="Deployment pipeline"
            />
          </label>
        )}
        <fieldset className="space-y-2">
          <legend className="form-label">Allowed services</legend>
          {services.length === 0 && (
            <p>Register a service to assign it to this key.</p>
          )}
          {services.map((s) => (
            <label
              className="card-well flex items-center gap-3 cursor-pointer"
              key={s.id}
            >
              <input
                type="checkbox"
                name="service_ids"
                value={s.id}
                defaultChecked={key?.service_ids.includes(s.id)}
              />
              <span className="flex-1 break-all">{s.name}</span>
              <span className="badge badge-neutral">{s.environment}</span>
            </label>
          ))}
        </fieldset>
      </>
    );
  }
  if (editor.kind === "service") {
    const s = editor.item;
    return (
      <>
        <label className="form-group">
          <span className="form-label">Service name</span>
          <input
            className="form-input"
            required
            name="name"
            maxLength={100}
            defaultValue={s?.name}
          />
        </label>
        <label className="form-group">
          <span className="form-label">Slug</span>
          <input
            className="form-input"
            name="slug"
            maxLength={36}
            required={!!s}
            defaultValue={s?.slug}
            placeholder="Generated from service name"
          />
        </label>
        <label className="form-group">
          <span className="form-label">Environment</span>
          <select
            name="environment"
            className="form-select"
            defaultValue={s?.environment ?? "production"}
          >
            {["production", "staging", "development"].map((env) => (
              <option key={env}>{env}</option>
            ))}
          </select>
        </label>
        <p className="card-description">
          Leave targets blank to use the 30-day defaults.
        </p>
        {(["success_target", "latency_target"] as const).map((key) => (
          <label key={key} className="form-group">
            <span className="form-label">
              {key === "success_target"
                ? "Successful requests (%)"
                : "Requests within 500 ms (%)"}
            </span>
            <input
              className="form-input"
              name={key}
              type="number"
              min="0.001"
              max="99.999"
              step="0.001"
              placeholder={key === "success_target" ? "99.9" : "95"}
              defaultValue={s?.[key] ?? ""}
            />
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            defaultChecked={!s || s.status === "active"}
            name="active"
          />
          Active service
        </label>
      </>
    );
  }
  const user = editor.item;
  return (
    <>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="form-group">
          <span className="form-label">First name</span>
          <input
            name="first_name"
            className="form-input"
            required
            maxLength={100}
            defaultValue={user?.first_name}
          />
        </label>
        <label className="form-group">
          <span className="form-label">Last name</span>
          <input
            name="last_name"
            className="form-input"
            required
            maxLength={100}
            defaultValue={user?.last_name}
          />
        </label>
      </div>
      <label className="form-group">
        <span className="form-label">Email</span>
        <input
          name={user ? undefined : "email"}
          type="email"
          required={!user}
          readOnly={!!user}
          className="form-input read-only:bg-muted"
          defaultValue={user?.email}
        />
      </label>
      {!user && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="form-group">
            <label htmlFor="member-password" className="form-label">
              Password
            </label>
            <PasswordInput
              name="password"
              id="member-password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              placeholder="At least 12 characters"
            />
          </div>
          <div className="form-group">
            <label htmlFor="member-confirmation" className="form-label">
              Confirm password
            </label>
            <PasswordInput
              name="confirmation"
              id="member-confirmation"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
            />
          </div>
        </div>
      )}
      <label className="form-group">
        <span className="form-label">Role</span>
        <select
          name="role"
          className="form-select"
          disabled={actor?.role !== "owner" || actor?.id === user?.id}
          defaultValue={user?.role ?? "member"}
        >
          {["member", "admin", "owner"].map((role) => (
            <option key={role}>{role}</option>
          ))}
        </select>
      </label>
      <label className="flex gap-2 items-center">
        <input
          name="active"
          type="checkbox"
          disabled={actor?.id === user?.id}
          defaultChecked={user?.is_active ?? true}
        />
        Active user
      </label>
    </>
  );
}

export default function Settings() {
  const actor = useSession();
  const [personal, setPersonal] = useState(false);
  if (!actor) return null;
  const admin = canManage(actor);
  const account = !admin || personal;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        description={
          account
            ? "Manage your profile and password."
            : "Manage services, API access and workspace membership."
        }
      >
        {admin && (
          <div
            className="segmented-switcher"
            role="group"
            aria-label="Settings view"
          >
            <button
              className={account ? "segmented-tab" : "segmented-tab active"}
              aria-pressed={!account}
              onClick={() => setPersonal(false)}
            >
              Workspace
            </button>
            <button
              className={account ? "segmented-tab active" : "segmented-tab"}
              aria-pressed={account}
              onClick={() => setPersonal(true)}
            >
              My account
            </button>
          </div>
        )}
      </PageHeader>
      {account ? <Account user={actor} /> : <WorkspaceSettings />}
    </div>
  );
}

function WorkspaceSettings() {
  const actor = useSession();
  const [workspace, setWorkspace] = useState("");
  const [services, setServices] = useState<Service[]>([]);
  const [keys, setKeys] = useState<AccessKey[]>([]);
  const [users, setUsers] = useState<WorkspaceUser[]>([]);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let current = true;
    async function load() {
      const { id } = await api.getWorkspace();
      const [s, k, u] = await Promise.all([
        api.listServices(id),
        api.listAccessKeys(id),
        api.listUsers(id),
      ]);
      if (current) {
        setWorkspace(id);
        setServices(s);
        setKeys(k);
        setUsers(u);
      }
    }
    load().catch((e) => {
      if (current) setError(message(e));
    });
    return () => {
      current = false;
    };
  }, []);
  function close() {
    setAction(null);
    setError("");
    setSecret("");
    setCopied(false);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!action || busy) return;
    const form = new FormData(e.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    if (
      action.kind === "user" &&
      !action.item &&
      form.get("password") !== form.get("confirmation")
    ) {
      setError("Passwords do not match.");
      e.currentTarget
        .querySelector<HTMLInputElement>("#member-confirmation")
        ?.focus();
      return;
    }
    const active = form.has("active");
    setError("");
    setBusy(true);
    try {
      if (action.kind === "service") {
        const service = action.item;
        if (service && action.remove) {
          await api.deleteService(service.id);
          setServices((prev) => prev.filter((s) => s.id !== service.id));
          setKeys((prev) =>
            prev.map((k) => ({
              ...k,
              service_ids: k.service_ids.filter((id) => id !== service.id),
            })),
          );
        } else {
          const body = {
            name: field("name"),
            slug: field("slug") || undefined,
            success_target: field("success_target")
              ? Number(field("success_target"))
              : null,
            latency_target: field("latency_target")
              ? Number(field("latency_target"))
              : null,
            environment: field("environment") as Service["environment"],
            status: active ? ("active" as const) : ("inactive" as const),
          };
          const saved = service
            ? await api.updateService(service.id, body)
            : await api.createService({ ...body, workspace_id: workspace });
          setServices((prev) =>
            service
              ? prev.map((s) => (s.id === saved.id ? saved : s))
              : [saved, ...prev],
          );
        }
      } else if (action.kind === "user") {
        const user = action.item;
        if (user && action.remove) {
          await api.deleteUser(user.id);
          setUsers((prev) => prev.filter((u) => u.id !== user.id));
        } else {
          const body = {
            first_name: field("first_name"),
            last_name: field("last_name"),
            role: (field("role") ||
              user?.role ||
              "member") as WorkspaceUser["role"],
            is_active: actor?.id === user?.id ? true : active,
          };
          const saved = user
            ? await api.updateUser(user.id, body)
            : await api.createUser({
                ...body,
                email: field("email"),
                password: String(form.get("password") ?? ""),
                workspace_id: workspace,
              });
          setUsers((prev) =>
            user
              ? prev.map((u) => (u.id === saved.id ? saved : u))
              : [saved, ...prev],
          );
        }
      } else {
        const key = action.item;
        const ids = form.getAll("service_ids").map(String);
        if (key && action.remove) {
          await api.deleteAccessKey(key.id);
          setKeys((prev) => prev.filter((k) => k.id !== key.id));
        } else if (key) {
          const updated = await api.updateAccessKey(key.id, ids);
          setKeys((prev) => prev.map((k) => (k.id === key.id ? updated : k)));
        } else {
          const { raw_key, ...created } = await api.createAccessKey({
            name: field("name"),
            service_ids: ids,
            workspace_id: workspace,
          });
          setKeys((prev) => [created, ...prev]);
          setSecret(raw_key);
          return;
        }
      }
      close();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  if (!workspace && !error)
    return <Loading variant="page" label="Loading workspace…" />;
  if (!workspace)
    return (
      <p role="alert" className="card-well">
        {error}
        {error && (
          <button
            className="button button-outline ml-3"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        )}
      </p>
    );
  const name =
    action?.kind === "user" ? action.item?.email : action?.item?.name;
  const verb = action?.remove
    ? action.kind === "key"
      ? "Revoke"
      : "Delete"
    : action?.item
      ? "Edit"
      : action?.kind === "key"
        ? "Create"
        : "Add";
  function keyCount(serviceId: string) {
    const count = keys.filter((k) => k.service_ids.includes(serviceId)).length;
    return `${count} API ${count === 1 ? "key" : "keys"}`;
  }
  const title = action ? `${verb} ${labels[action.kind]}` : "";
  return (
    <div className="space-y-5">
      <Section
        icon={Server}
        tint=""
        title="Registered services"
        description="Configure each source and its environment."
        count={services.length}
        add="Add service"
        onAdd={() => setAction({ kind: "service" })}
      >
        {services.map((s) => (
          <Row
            key={s.id}
            title={s.name}
            subtitle={s.slug}
            active={s.status === "active"}
            edit={() => setAction({ kind: "service", item: s })}
            remove={() => setAction({ kind: "service", item: s, remove: true })}
          >
            <span
              className={`badge capitalize ${s.environment === "production" ? "badge-info" : s.environment === "staging" ? "badge-warning" : "badge-neutral"}`}
            >
              {s.environment}
            </span>
            <span className="text-neutral-foreground">{keyCount(s.id)}</span>
          </Row>
        ))}
      </Section>
      <Section
        icon={KeyRound}
        tint="icon-box-amber"
        title="API access keys"
        description="Review and change the services assigned to each key."
        count={keys.length}
        add="Create API key"
        onAdd={() => setAction({ kind: "key" })}
      >
        {keys.map((k) => (
          <Row
            key={k.id}
            title={k.name}
            subtitle={k.key_prefix + "••••••••"}
            active={k.is_active}
            revoke
            edit={() => setAction({ kind: "key", item: k })}
            remove={() => setAction({ kind: "key", item: k, remove: true })}
          >
            <span className="w-full text-neutral-foreground">
              Allowed services
            </span>
            {k.service_ids.length === 0
              ? "No services assigned"
              : k.service_ids.map((id) => {
                  const s = services.find((s) => s.id === id);
                  return (
                    <span
                      key={id}
                      className="badge badge-info whitespace-normal break-all"
                    >
                      {s
                        ? `${s.name} · ${s.environment}`
                        : "Unavailable service"}
                    </span>
                  );
                })}
          </Row>
        ))}
      </Section>
      <Section
        icon={Users}
        tint="icon-box-emerald"
        title="Workspace users"
        description="New members must verify their email before signing in. Email addresses cannot be changed."
        count={users.length}
        add="Add user"
        onAdd={() => setAction({ kind: "user" })}
      >
        {users.map((u) => (
          <Row
            key={u.id}
            title={u.first_name + " " + u.last_name}
            initials={u.first_name[0] + u.last_name[0]}
            subtitle={u.email}
            active={u.is_active}
            edit={
              actor?.role === "owner" || u.role === "member"
                ? () => setAction({ kind: "user", item: u })
                : undefined
            }
            remove={
              actor?.id !== u.id &&
              (actor?.role === "owner" || u.role === "member")
                ? () => setAction({ kind: "user", item: u, remove: true })
                : undefined
            }
          >
            <span className="badge badge-neutral capitalize">{u.role}</span>
            <span
              className={
                u.email_verified_at
                  ? "badge badge-success"
                  : "badge badge-warning"
              }
            >
              {u.email_verified_at ? "Verified" : "Unverified"}
            </span>
          </Row>
        ))}
      </Section>
      <Dialog.Root
        open={!!action}
        onOpenChange={(open) => {
          if (!open && !busy) close();
        }}
      >
        {action && (
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay">
              <Dialog.Content
                className="dialog"
                aria-describedby={undefined}
                onPointerDownOutside={(e) => {
                  if (secret) e.preventDefault();
                }}
              >
                <div className="dialog-header">
                  <Dialog.Title className="dialog-title">
                    {secret ? "Save your API key" : title}
                  </Dialog.Title>
                  <Dialog.Close
                    className="button button-ghost button-icon"
                    aria-label="Close"
                    disabled={busy}
                  >
                    <X size={16} />
                  </Dialog.Close>
                </div>
                {secret ? (
                  <>
                    <div className="dialog-content">
                      <p>Copy this key now. It will only be shown once.</p>
                      <code className="card-well break-all">{secret}</code>
                      {error && (
                        <p role="alert" className="form-error">
                          {error}
                        </p>
                      )}
                    </div>
                    <div className="dialog-footer">
                      <Dialog.Close className="button button-outline">
                        Done
                      </Dialog.Close>
                      <button
                        className="button button-default"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(secret);
                            setCopied(true);
                          } catch {
                            setError(
                              "Select the key above and copy it manually.",
                            );
                          }
                        }}
                      >
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? "Copied" : "Copy key"}
                      </button>
                    </div>
                  </>
                ) : (
                  <form onSubmit={submit}>
                    <div className="dialog-content">
                      {action.remove ? (
                        <p>
                          {verb} <strong>{name}</strong>?{" "}
                          {action.kind === "service"
                            ? "This removes the service from its API keys. "
                            : ""}
                          This cannot be undone.
                        </p>
                      ) : (
                        <Fields editor={action} services={services} />
                      )}
                      {error && (
                        <p role="alert" className="form-error">
                          {error}
                        </p>
                      )}
                    </div>
                    <div className="dialog-footer">
                      <Dialog.Close
                        type="button"
                        className="button button-outline"
                        disabled={busy}
                      >
                        Cancel
                      </Dialog.Close>
                      <button
                        type="submit"
                        disabled={busy}
                        className={`button ${action.remove ? "button-danger" : "button-default"}`}
                      >
                        {busy
                          ? "Saving…"
                          : action.remove
                            ? verb
                            : action.item
                              ? "Save changes"
                              : title}
                      </button>
                    </div>
                  </form>
                )}
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        )}
      </Dialog.Root>
    </div>
  );
}
