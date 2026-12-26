import {
  NavLink,
  Outlet,
  Link,
  useLocation,
  useOutletContext,
} from "react-router-dom";
import {
  LayoutDashboard,
  RadioTower,
  Inbox,
  TriangleAlert,
  FlaskConical,
  Bell,
  BellRing,
} from "lucide-react";
import { useEffect, useState, useRef } from "react";
import { Mark } from "../../brand/Logo";
import { useLive } from "../../api/useLive";
import type { OverviewData } from "../../api/data";
import { AccessScreen } from "../ui/AccessScreen";
import { ErrorState } from "../ui/ErrorState";
import { SectionSkeleton } from "../ui/Skeleton";

const tabs = [
  ["/", "Overview", LayoutDashboard],
  ["/events", "Events", Inbox],
  ["/incidents", "Incidents", TriangleAlert],
  ["/destinations", "Destinations", RadioTower],
  ["/playground", "Playground", FlaskConical],
] as const;
export function useDashboard() {
  return useOutletContext<{
    data: OverviewData;
    refresh: () => Promise<void>;
  }>();
}

function Alerts({ count }: { count: number }) {
  const [enabled, set] = useState(
    () =>
      localStorage.alerts === "on" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const [open, show] = useState(false);
  const [message, info] = useState("");
  const previous = useRef(count);
  useEffect(() => {
    if (enabled && count > previous.current) {
      try {
        new Notification("Undropped", {
          body:
            count +
            " deliveries or events need attention. Open Overview to review.",
        });
      } catch {
        info("Browser notifications are unavailable on this device.");
      }
    }
    previous.current = count;
  }, [count, enabled]);
  async function toggle() {
    if (
      !enabled &&
      (!("Notification" in window) ||
        (await Notification.requestPermission()) !== "granted")
    ) {
      info("Allow notifications in browser settings or use the in-app alerts.");
      return;
    }
    set(!enabled);
    localStorage.alerts = enabled ? "off" : "on";
    info("");
  }
  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") show(false);
      }}
    >
      <button
        className="icon-button"
        aria-label="Delivery alerts"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        {enabled ? <BellRing size={18} /> : <Bell size={18} />}
        {count > 0 && <b className="red-dot" />}
      </button>
      {open && (
        <section className="popover panel">
          <h2>Delivery alerts</h2>
          <p className="hint my-3">
            {count
              ? count + " items need attention. Check Overview."
              : "Nothing needs your attention."}
          </p>
          <p className="hint mb-3">
            Get browser alerts for failed, overdue or unrouted deliveries while
            this tab is open.
          </p>
          <button className="action" onClick={toggle}>
            {enabled ? "Disable" : "Enable"} browser alerts
          </button>
          <p role="status" className="hint">
            {message}
          </p>
        </section>
      )}
    </div>
  );
}
export function AppShell() {
  const live = useLive<OverviewData>("/api/overview");
  const { pathname } = useLocation();
  const t = live.data?.totals;
  const count = t ? t.failed + t.overdue + t.unmatched : 0;
  useEffect(() => {
    document.title =
      (count ? "(" + count + ") " : "") +
      (tabs.find(([p]) => p === pathname)?.[1] ?? "Workspace") +
      " · Undropped";
  }, [pathname, count]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  if (live.needsAuth) return <AccessScreen onAccess={live.refresh} />;
  if (!live.data)
    return (
      <main className="wrap py-12">
        {live.error ? (
          <ErrorState resource="workspace" retry={live.refresh} />
        ) : (
          <SectionSkeleton />
        )}
      </main>
    );
  return (
    <>
      <header className="top">
        <div className="wrap bar">
          <Link to="/" className="brand">
            <Mark className="size-8" />
            Undropped
          </Link>
          <nav aria-label="Workspace">
            {tabs.map(([p, label, Icon]) => (
              <NavLink key={p} to={p} aria-label={label} end>
                <Icon size={17} />
                {label}
                {p === "/incidents" && t && t.failed > 0 && (
                  <b className="badge">{t.failed}</b>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="bar-end">
            <span className="live">
              <i className={live.stale ? "bad" : ""} />
              {live.stale ? "Offline" : "Live"}
            </span>
            <Alerts count={count} />
          </div>
        </div>
      </header>
      <main className="wrap content">
        {live.stale && (
          <div className="notice" role="alert">
            Connection lost. Showing the last known state.{" "}
            <button className="action" onClick={live.refresh}>
              Retry
            </button>
          </div>
        )}
        <Outlet context={{ data: live.data, refresh: live.refresh }} />
      </main>
    </>
  );
}
