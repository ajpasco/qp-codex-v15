import { useCallback, useEffect, useRef, useState } from "react";

import { loadCreatorProof } from "../../../lib/poll-storage";
import { type Ballot, formatCount, formatTotal, type PollSnapshot } from "../../../lib/polls";
import { Icon, Notice, PollShell } from "../../_components/poll-shell";
import { EditPoll, editingClosed } from "./edit-poll";
import styles from "./public-poll.module.css";
import { usePollAccess } from "./use-poll-access";
import { VotingBallot } from "./voting-ballot";

export function PollView({ pollId, snapshot, stale, onRefresh }: {
  pollId: string;
  snapshot: PollSnapshot;
  stale: boolean;
  onRefresh: (snapshot?: { kind: "loaded"; pollId: string; snapshot: PollSnapshot }) => void;
}) {
  const refresh = useCallback((updated?: PollSnapshot) => {
    onRefresh(updated && { kind: "loaded", pollId, snapshot: updated });
  }, [onRefresh, pollId]);
  const { voting, creatorProof } = usePollAccess(pollId, refresh);
  const [draft, setDraft] = useState<Ballot | null>(null);
  const [proofCleared, setProofCleared] = useState(false);
  const [editingLocked, setEditingLocked] = useState(false);
  const returnFocus = useRef<"edit" | "question" | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { question, options } = snapshot;
  const total = options.reduce((sum, option) => sum + option.count, 0);
  const closed = editingLocked || total > 0;

  useEffect(() => {
    if (draft || !returnFocus.current) return;
    const target = returnFocus.current === "edit" ? editButton.current ?? heading.current : heading.current;
    returnFocus.current = null;
    target?.focus();
  }, [draft]);

  async function openEditor() {
    if (await loadCreatorProof(pollId) !== creatorProof) {
      setProofCleared(true);
      heading.current?.focus();
      return;
    }
    setDraft((current) => current ?? { question, options: options.map(({ label }) => label) });
  }

  const headerStatus = stale ? (
    <span className={`${styles.headerStatus} ${styles.lastKnown}`}>Last known · {formatTotal(total)}</span>
  ) : (
    <span className={`${styles.headerStatus} ${styles.liveStatus}`}>
      <span className={styles.liveDesktop}>Live results</span>
      <span className={styles.livePhone}>Live · {formatTotal(total)}</span>
    </span>
  );
  return (
    <PollShell wide={!draft} headerStatus={draft ? undefined : headerStatus}>
      <div hidden={draft !== null}>
        <div className="panel-body split">
          <div>
            <h1 className="question" tabIndex={-1} ref={heading}>{question}</h1>
            <VotingBallot pollId={pollId} options={options} access={voting} refresh={refresh} editing={draft !== null} />
            {!draft && creatorProof && !proofCleared && (
              <section className={styles.management} aria-labelledby="management-heading">
                <h2 id="management-heading">Manage poll</h2>
                {closed ? <Notice tone="warn">{editingClosed}</Notice> : (
                  <button tabIndex={0} className="button" type="button" ref={editButton} onClick={openEditor}>
                    <Icon name="edit" />Edit poll
                  </button>
                )}
              </section>
            )}
          </div>
          <Tally options={options} stale={stale} total={total} />
        </div>
      </div>
      {draft && (
        <EditPoll pollId={pollId} initial={draft}
          onSaved={(updated) => {
            returnFocus.current = "question";
            refresh(updated);
            setDraft(null);
          }}
          onClosed={() => {
            setEditingLocked(true);
            refresh();
          }}
          onCancel={() => {
            returnFocus.current = "edit";
            setDraft(null);
          }}
        />
      )}
    </PollShell>
  );
}

function Tally({ options, stale, total }: Pick<PollSnapshot, "options"> & { stale: boolean; total: number }) {
  return (
    <aside className="readout" aria-labelledby="tally-heading">
      <div className="tally-heading">
        <h2 id="tally-heading">{stale ? "Last known tally" : "Current tally"}</h2>
        <span className="metric total">{formatTotal(total)}</span>
      </div>
      {stale && (
        <div className={styles.staleNotice}>
          <Notice tone="warn">Counts may be out of date.</Notice>
        </div>
      )}
      <ul className="tally-list" role="list">
        {options.map(({ id, label, count }) => (
          <li key={id} className="tally-row">
            <div className="tally-label"><span>{label}</span><span className="metric">{formatCount(count)}</span></div>
            <span className="track" aria-hidden="true">
              <span className="fill" style={{ width: total ? `${count / total * 100}%` : "0%" }} />
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
