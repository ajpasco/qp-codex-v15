import Link from "next/link";
import { useEffect, useRef } from "react";

import { Icon, Notice, PollShell } from "../../_components/poll-shell";
import styles from "./public-poll.module.css";

export function DeletePoll({ status, onConfirm, onCancel }: {
  status: "confirm" | "pending" | "failed" | "deleted";
  onConfirm: () => void;
  onCancel?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const pending = status === "pending";
  const failed = status === "failed";
  const deleted = status === "deleted";

  useEffect(() => {
    if (status === "failed") retry.current?.focus();
    else if (status !== "pending") heading.current?.focus();
  }, [status]);

  return (
    <PollShell>
      <div className="panel-body">
        <div className={deleted ? "panel-icon" : `panel-icon ${styles.deleteIcon}`}>
          <Icon name={deleted ? "check" : "trash"} />
        </div>
        <h1 className="heading" tabIndex={-1} ref={heading}>{deleted ? "Poll deleted." : "Delete this poll?"}</h1>
        {deleted ? (
          <>
            <p className="description">The poll link and its results are now unavailable.</p>
            <div className="actions">
              <Link tabIndex={0} className="button primary" href="/">Create a poll</Link>
            </div>
          </>
        ) : (
          <>
            <p className="description">Deleting this poll makes its link and results unavailable to everyone.</p>
            {failed && <Notice tone="bad">Couldn&apos;t confirm deletion. Try again.</Notice>}
            <div className="actions" aria-busy={pending}>
              <button tabIndex={0} ref={retry} type="button" className={`button ${styles.deleteConfirm}`}
                disabled={pending} onClick={onConfirm}>
                {pending ? "Deleting…" : failed ? "Try again" : "Delete poll"}
              </button>
              {onCancel && (
                <button tabIndex={0} type="button" className="button" disabled={pending} onClick={onCancel}>
                  Cancel
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </PollShell>
  );
}
