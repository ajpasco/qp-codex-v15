import type { ReactNode } from "react";

import "../globals.css";
import styles from "./poll-shell.module.css";

const marks = {
  poll: <path d="M5 19h14M7 15v-3m5 3V5m5 10V8" />,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: <path d="m4 20 4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20Zm11-13 3 3" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6" />,
  remove: <path d="M6 6l12 12M18 6 6 18" />,
  link: <path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m2 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 4H6a2 2 0 0 0-2 2v10" /></>,
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5m0 3h.01" /></>,
};

export function Icon({ name }: { name: keyof typeof marks }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{marks[name]}</svg>;
}

export function PollShell({ children, wide = false, headerStatus }: {
  children: ReactNode;
  wide?: boolean;
  headerStatus?: ReactNode;
}) {
  return (
    <main className={wide ? "workspace workspace-wide" : "workspace"}>
      <div className="poll-panel">
        <header className="app-bar">
          <span className="wordmark"><span className="brand-mark"><Icon name="poll" /></span>Quick Poll</span>
          {headerStatus}
        </header>
        {children}
      </div>
    </main>
  );
}

export function Notice({ children, tone }: { children: ReactNode; tone: "bad" | "warn" | "good" }) {
  return (
    <p className={`notice ${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon name={tone === "good" ? "check" : "alert"} />
      <span>{children}</span>
    </p>
  );
}

export function UnavailablePoll() {
  return (
    <div className="panel-body">
      <div className={`panel-icon ${styles.unavailableIcon}`}><Icon name="alert" /></div>
      <h1>This poll is unavailable.</h1>
    </div>
  );
}
