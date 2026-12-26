import {
  Box,
  ShoppingBag,
  Mail,
  Server,
  CreditCard,
  Undo2,
  PackageCheck,
  ArrowUpRight,
  ChevronRight,
} from "lucide-react";
import { Link } from "react-router-dom";
import { timeAgo, absoluteTime } from "../lib/time";
import type { EventListItem } from "../api/data";

const names: Record<string, string> = {
  "sim-fail": "Orders API",
  "sim-ok": "Email receipts",
  "sim-slow": "Inventory",
};
export const display = (name: string) =>
  Object.hasOwn(names, name) ? names[name] : name;
export const n = (number: number, word: string, plural = word + "s") =>
  number.toLocaleString() + " " + (number === 1 ? word : plural);
export const age = (at: string) =>
  timeAgo(at) === "0s" ? "Just now" : timeAgo(at) + " ago";
export function AppIcon({ name }: { name: string }) {
  const Icon =
    name === "sim-fail"
      ? ShoppingBag
      : name === "sim-slow"
        ? Box
        : name === "sim-ok"
          ? Mail
          : Server;
  return (
    <span className={"app-icon " + (Object.hasOwn(names, name) ? name : "")}>
      <Icon size={19} strokeWidth={1.8} />
    </span>
  );
}
export function Pill({
  tone = "plain",
  children,
}: {
  tone?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={"pill " + tone}>
      <i />
      {children}
    </span>
  );
}
export function eventState(e: EventListItem) {
  const ds = e.deliveries;
  const done = ds.filter((d) => d.status === "delivered").length;
  if (!ds.length) return ["bad", "No route"];
  if (done === ds.length) return ["good", "Delivered"];
  if (ds.some((d) => d.status === "failed")) return ["bad", "Failed"];
  if (ds.some((d) => d.paused && d.status !== "delivered"))
    return ["plain", "Paused"];
  if (
    ds.some(
      (d) =>
        (d.status === "pending" || d.status === "awaiting_retry") &&
        d.nextAttemptAt &&
        Date.parse(d.nextAttemptAt) < Date.now() - 15000,
    )
  )
    return ["bad", "Overdue"];
  if (ds.some((d) => d.status === "awaiting_retry"))
    return ["waiting", "Retrying"];
  return ["plain", "Queued"];
}
export function EventName({ type }: { type: string }) {
  const clean = type.replace(/^playground\./, "");
  const Icon = clean.includes("refund")
    ? Undo2
    : clean.includes("order")
      ? PackageCheck
      : clean.includes("payment")
        ? CreditCard
        : ArrowUpRight;
  return (
    <span className="event-name">
      <span className="event-glyph">
        <Icon size={16} />
      </span>
      <code title={type}>{clean}</code>
    </span>
  );
}
export function reference(e: EventListItem) {
  return e.reference || "…" + e.id.slice(-9);
}
export function EventRow({
  ev,
  to,
  selected,
  compact,
  onOpen,
}: {
  onOpen?: React.MouseEventHandler<HTMLAnchorElement>;
  ev: EventListItem;
  to: string;
  selected?: boolean;
  compact?: boolean;
}) {
  const [tone, label] = eventState(ev);
  const done = ev.deliveries.filter((d) => d.status === "delivered").length;
  const amount =
    ev.amount && ev.currency?.toLowerCase() === "usd"
      ? "$" + (Number(ev.amount) / 100).toFixed(2)
      : "";
  return (
    <Link
      to={to}
      onClick={onOpen}
      className={
        "event-row " +
        (compact ? "compact " : "") +
        (selected ? "selected" : "")
      }
      aria-current={selected || undefined}
    >
      <EventName type={ev.type} />
      <span className="reference">
        {reference(ev)} {amount && <small>{amount}</small>}
      </span>
      <span className="ratio">
        {done} of {ev.deliveries.length} delivered
      </span>
      <Pill tone={tone}>{label}</Pill>
      <time title={absoluteTime(ev.receivedAt)}>{age(ev.receivedAt)}</time>
      <ChevronRight size={15} aria-hidden />
    </Link>
  );
}
