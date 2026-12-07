import { useCallback, useEffect, useRef, useState } from "react";

import { loadCreatorProof } from "../../../lib/poll-storage";
import { formatCount, formatTotal, type PollSnapshot } from "../../../lib/polls";
import { Icon, Notice, PollShell } from "../../_components/poll-shell";
import { EditPoll, editingClosed } from "./edit-poll";
import styles from "./public-poll.module.css";
import { usePollAccess } from "./use-poll-access";
import { VotingBallot } from "./voting-ballot";

export function PollView({ pollId, snapshot, stale, onRefresh, deleting, onDelete, onProofLost }: {
  pollId: string;
  snapshot: PollSnapshot;
  stale: boolean;
  onRefresh: (snapshot?: { kind: "loaded"; pollId: string; snapshot: PollSnapshot }) => void;
  deleting: boolean;
  onDelete: (pollId: string, proof: string) => void;
  onProofLost: () => void;
}) {
  const refresh = useCallback((updated?: PollSnapshot) => {
    onRefresh(updated && { kind: "loaded", pollId, snapshot: updated });
  }, [onRefresh, pollId]);
  const [draft, setDraft] = useState<PollSnapshot | null>(null);
  const closeEditor = useCallback(() => setDraft(null), []);
  const closeManagement = useCallback(() => {
    closeEditor();
    onProofLost();
  }, [closeEditor, onProofLost]);
  const { voting, creatorProof, clearCreatorProof } = usePollAccess(pollId, refresh, closeManagement);
  const [editingLocked, setEditingLocked] = useState(false);
  const returnFocus = useRef<"edit" | "question" | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const restoreDeleteFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { question, options } = snapshot;
  const total = options.reduce((sum, option) => sum + option.count, 0);
  const closed = editingLocked || total > 0;
  const editorOpen = draft !== null && creatorProof !== null;

  useEffect(() => {
    if (editorOpen || !returnFocus.current) return;
    const target = returnFocus.current === "edit" ? editButton.current ?? heading.current : heading.current;
    returnFocus.current = null;
    target?.focus();
  }, [editorOpen]);

  useEffect(() => {
    if (deleting || !restoreDeleteFocus.current) return;
    restoreDeleteFocus.current = false;
    (deleteButton.current ?? heading.current)?.focus();
  }, [deleting]);

  async function openEditor() {
    const stored = await loadCreatorProof(pollId);
    if (stored === undefined) return;
    if (stored !== creatorProof) {
      clearCreatorProof();
      heading.current?.focus();
      return;
    }
    returnFocus.current = "question";
    setDraft((current) => current ?? snapshot);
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
    <PollShell wide={!editorOpen} headerStatus={editorOpen ? undefined : headerStatus}>
      <div hidden={editorOpen}>
        <div className="panel-body split">
          <div>
            <h1 className="question" tabIndex={-1} ref={heading}>{question}</h1>
            <VotingBallot pollId={pollId} options={options} access={voting} refresh={refresh} editing={editorOpen} />
            {!editorOpen && creatorProof && (
              <section className={styles.management} aria-labelledby="management-heading">
                <h2 id="management-heading">Manage poll</h2>
                {closed && <Notice tone="warn">{editingClosed}</Notice>}
                <div className={styles.managementActions}>
                  {!closed && (
                    <button tabIndex={0} className="button" type="button" ref={editButton} onClick={openEditor}>
                      <Icon name="edit" />Edit poll
                    </button>
                  )}
                  <button tabIndex={0} className="button" type="button" ref={deleteButton} onClick={() => {
                    restoreDeleteFocus.current = true;
                    onDelete(pollId, creatorProof);
                  }}>
                    <Icon name="trash" />Delete poll
                  </button>
                </div>
              </section>
            )}
          </div>
          <Tally options={options} stale={stale} total={total} />
        </div>
      </div>
      {editorOpen && (
        <EditPoll pollId={pollId} creatorProof={creatorProof} initial={draft} votingStarted={closed}
          onSaved={(updated) => {
            refresh(updated);
            closeEditor();
          }}
          onClosed={() => {
            setEditingLocked(true);
            refresh();
          }}
          onConflict={refresh}
          onProofLost={clearCreatorProof}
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
