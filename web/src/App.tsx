import { Route, Routes } from "react-router-dom";
import { AppShell } from "./components/layout/AppShell";
import { OverviewPage } from "./pages/Overview";
import { EventsPage } from "./pages/Events";
import { IncidentsPage } from "./pages/Incidents";
import { DestinationsPage } from "./pages/Destinations";
import { PlaygroundPage } from "./pages/Playground";
import { EmptyState } from "./components/ui/EmptyState";
import { buttonClass } from "./components/ui/Button";
import { Link } from "react-router-dom";

function NotFoundPage() {
  return (
    <EmptyState
      headline="Page not found"
      detail="The address doesn't match any undropped route."
      action={
        <Link to="/" className={buttonClass("secondary", "sm")}>
          Back to overview
        </Link>
      }
      className="mt-10"
    />
  );
}

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route path="events" element={<EventsPage />} />
        <Route path="incidents" element={<IncidentsPage />} />
        <Route path="destinations" element={<DestinationsPage />} />
        <Route path="playground" element={<PlaygroundPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
