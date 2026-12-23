import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Activity,
  FlaskConical,
  Inbox,
  Server,
  TriangleAlert,
} from "lucide-react";
import { Mark, Wordmark } from "../../brand/Logo";
import { cn } from "../../lib/cn";
import { useFixtures } from "../../fixtures/store";
import type { Scenario } from "../../fixtures/types";
import { FIXTURES_ENABLED } from "../../api/data.js";

const NAV = [
  { to: "/", label: "Overview", icon: Activity },
  { to: "/events", label: "Events", icon: Inbox },
  { to: "/incidents", label: "Incidents", icon: TriangleAlert },
  { to: "/destinations", label: "Destinations", icon: Server },
  { to: "/playground", label: "Playground", icon: FlaskConical },
] as const;

/** One nav item = one component, so the location hook runs per item. */
function NavItem({
  item,
  active,
  variant,
}: {
  item: (typeof NAV)[number];
  active: boolean;
  variant: "sidebar" | "bottom";
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      aria-current={active ? "page" : undefined}
      className={
        variant === "sidebar"
          ? cn(
              "flex h-8 items-center gap-2.5 rounded-sm px-3 text-sm transition-colors duration-100",
              active
                ? "bg-subtle font-medium text-ink"
                : "text-ink-2 hover:bg-subtle/60 hover:text-ink",
            )
          : cn(
              "flex min-w-0 flex-col items-center justify-center gap-1 px-1",
            )
      }
    >
      {variant === "sidebar" && (
        <>
          <Icon className={cn("h-4 w-4", active ? "text-ink" : "text-ink-3")} />
          {item.label}
        </>
      )}
      {variant === "bottom" && (
        <>
          <Icon
            className={cn("h-[18px] w-[18px] shrink-0", active ? "text-ink" : "text-ink-3")}
          />
          <span
            className={cn(
              "max-w-full truncate text-[10px] leading-none max-[359px]:text-[9px]",
              active ? "font-medium text-ink" : "text-ink-3",
            )}
          >
            {item.label}
          </span>
        </>
      )}
    </NavLink>
  );
}

/** Small wrapper so each item owns its own hook call. */
function NavList({ variant }: { variant: "sidebar" | "bottom" }) {
  const { pathname } = useLocation();
  return (
    <>
      {NAV.map((item) => {
        const active = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
        return <NavItem key={item.to} item={item} active={active} variant={variant} />;
      })}
    </>
  );
}

function FixturePreviewBlock() {
  const { scenario, setScenario } = useFixtures();
  const options: Array<{ id: Scenario; label: string }> = [
    { id: "active", label: "Active" },
    { id: "healthy", label: "Healthy" },
    { id: "empty", label: "Empty" },
    { id: "loading", label: "Loading" },
    { id: "error", label: "Error" },
  ];
  return (
    <div className="mt-auto mb-4 px-3">
      <p className="text-2xs font-medium uppercase tracking-widest text-ink-3">
        Fixture preview (dev only)
      </p>
      <div className="mt-2 grid grid-cols-3 gap-1 rounded-sm border border-line bg-subtle p-1">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={() => setScenario(o.id)}
            aria-pressed={scenario === o.id}
            className={cn(
              "h-5 rounded-[3px] text-2xs font-medium transition-colors duration-100",
              scenario === o.id
                ? "bg-surface text-ink shadow-sm"
                : "text-ink-3 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-2xs leading-relaxed text-ink-3">
        Sample data for design preview only · never presented as real
        operational data.
      </p>
    </div>
  );
}

function MobileTopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-surface px-4 lg:hidden">
      <span className="flex items-center gap-2 text-ink">
        <Mark className="h-4.5 w-4.5" />
        <Wordmark />
      </span>
      {FIXTURES_ENABLED && (
        <span className="rounded-full border border-line-strong px-2 py-0.5 text-2xs font-medium text-ink-3">
          fixture data (dev)
        </span>
      )}
    </header>
  );
}

export function AppShell() {
  return (
    <div className="min-h-dvh bg-bg">
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-56 flex-col border-r border-line bg-surface px-3 py-4 lg:flex">
        <span className="flex items-center gap-2 px-3 pt-1 text-ink">
          <Mark className="h-5 w-5" />
          <Wordmark className="text-base" />
        </span>
        <nav className="mt-7 flex flex-col gap-0.5" aria-label="Primary">
          <NavList variant="sidebar" />
        </nav>
        {FIXTURES_ENABLED && <FixturePreviewBlock />}
      </aside>

      <div className="lg:pl-56">
        <MobileTopBar />
        <main className="mx-auto w-full max-w-7xl px-4 pb-28 pt-6 sm:px-6 lg:pb-10 lg:pt-8">
          <Outlet />
        </main>
      </div>

      <nav
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="Primary"
      >
        <NavList variant="bottom" />
      </nav>
    </div>
  );
}
