import { ChevronsUpDown, Settings2, UserRound } from "lucide-react";
import { Popover } from "radix-ui";
import { Link } from "react-router-dom";
import { canManage, useSession } from "@/lib/session";
import { routes } from "@/routes/manifest";
import SignOutButton from "./SignOutButton";

export default function AccountMenu({
  compact,
  close,
}: {
  compact: boolean;
  close?: () => void;
}) {
  const user = useSession();
  if (!user) return null;
  const name =
    [user.first_name, user.last_name].filter(Boolean).join(" ") || user.email;
  const avatar = (
    <span className="size-8 rounded-full shrink-0 bg-primary/10 text-primary grid place-items-center text-sm font-semibold uppercase">
      {name.charAt(0)}
    </span>
  );
  const item =
    "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-card-nested focus-visible:bg-card-nested";
  return (
    <div className={`sidebar-footer ${compact ? "px-2" : "px-3"}`}>
      <Popover.Root>
        <Popover.Trigger
          aria-label="Account menu"
          title="Account menu"
          className="flex w-full items-center justify-center gap-2 rounded-lg p-2 text-left hover:bg-card-nested data-[state=open]:bg-card-nested"
        >
          {avatar}
          {!compact && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {name}
                </span>
                <span className="block text-xs capitalize text-neutral-foreground">
                  {user.role}
                </span>
              </span>
              <ChevronsUpDown size={16} className="text-neutral-foreground" />
            </>
          )}
        </Popover.Trigger>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          aria-label="Account shortcuts"
          className="z-50 w-72 max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border border-border bg-card text-foreground shadow-lg"
        >
          <div className="flex items-center gap-3 border-b border-border bg-card-nested p-4">
            {avatar}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{name}</p>
              <p
                className="truncate text-xs text-neutral-foreground"
                title={user.email}
              >
                {user.email}
              </p>
            </div>
          </div>
          <div className="p-1.5">
            <Popover.Close asChild>
              <Link
                className={item}
                onClick={close}
                to={routes.settings.path + "?view=account"}
              >
                <UserRound size={16} />
                My account
              </Link>
            </Popover.Close>
            {canManage(user) && (
              <Popover.Close asChild>
                <Link
                  className={item}
                  onClick={close}
                  to={routes.settings.path}
                >
                  <Settings2 size={16} />
                  Workspace settings
                </Link>
              </Popover.Close>
            )}
          </div>
          <div className="border-t border-border p-1.5">
            <SignOutButton menuItem />
          </div>
        </Popover.Content>
      </Popover.Root>
    </div>
  );
}
