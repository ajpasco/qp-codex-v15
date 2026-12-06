"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  formatCount, formatTotal, loadPoll, type LoadResult, POLL_REFRESH_MS, type PollSnapshot,
} from "../../../lib/polls";
import { Notice, PollShell } from "../../_components/poll-shell";
import styles from "./public-poll.module.css";
import { VotingBallot } from "./voting-ballot";

const TALLY_FRESHNESS_MS = 10_000;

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

export function PublicPoll({ pollId }: { pollId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [stale, setStale] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  const lastSuccess = useRef<{ revision: number; receivedAt: number } | null>(null);

  useEffect(() => {
    // Regular ticks share this attempt, so a slow read can still deliver a valid revision.
    const controller = new AbortController();
    activeRead.current = controller;
    let refreshTimer: number | undefined;
    let staleTimer: number | undefined;

    function stop() {
      controller.abort();
      window.clearInterval(refreshTimer);
      window.clearTimeout(staleTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }

    function updateStaleness() {
      window.clearTimeout(staleTimer);
      if (!lastSuccess.current) return;
      const remaining = lastSuccess.current.receivedAt + TALLY_FRESHNESS_MS - performance.now();
      setStale(remaining <= 0);
      if (remaining > 0) {
        staleTimer = window.setTimeout(() => setStale(true), remaining);
      }
    }

    function scheduleRefresh() {
      window.clearInterval(refreshTimer);
      if (document.visibilityState === "visible") {
        refreshTimer = window.setInterval(() => { void readSnapshot(); }, POLL_REFRESH_MS);
      }
    }

    function onVisibilityChange() {
      scheduleRefresh();
      if (document.visibilityState === "visible") {
        updateStaleness();
        void readSnapshot();
      }
    }

    async function readSnapshot(entryRead = false) {
      if (controller.signal.aborted) return;
      const response = await loadPoll(pollId, controller.signal);
      if (controller.signal.aborted) return;

      const previous = lastSuccess.current;
      if (response.kind === "unavailable") {
        stop();
        setResult(response);
        return;
      }
      if (response.kind === "failed") {
        // The entry error offers Retry while background reads can still recover this attempt.
        if (entryRead && !previous) setResult(response);
        return;
      }
      const { revision } = response.snapshot;
      if (previous && revision < previous.revision) return;

      lastSuccess.current = { revision, receivedAt: performance.now() };
      if (!previous || revision > previous.revision) setResult(response);
      updateStaleness();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    scheduleRefresh();
    updateStaleness();
    void readSnapshot(true);
    return stop;
  }, [pollId, attempt]);

  const refreshAfterVote = useCallback(() => {
    if (activeRead.current?.signal.aborted) return;
    activeRead.current?.abort();
    setAttempt((previous) => previous + 1);
  }, []);

  function retry() {
    const controller = activeRead.current;
    if (!controller || controller.signal.aborted) return;
    controller.abort();
    // A refresh may have queued a successful result while the Retry button was still visible.
    setResult((current) => current?.kind === "failed" ? null : current);
    setAttempt((previous) => previous + 1);
  }

  if (result?.kind === "loaded") {
    const { question, options } = result.snapshot;
    const total = options.reduce((sum, option) => sum + option.count, 0);
    const headerStatus = stale ? (
      <span className={`${styles.headerStatus} ${styles.lastKnown}`}>Last known · {formatTotal(total)}</span>
    ) : (
      <span className={`${styles.headerStatus} ${styles.liveStatus}`}>
        <span className={styles.liveDesktop}>Live results</span>
        <span className={styles.livePhone}>Live · {formatTotal(total)}</span>
      </span>
    );
    return (
      <PollShell wide headerStatus={headerStatus}>
        <div className="panel-body split">
          <div>
            <h1 className="question">{question}</h1>
            <VotingBallot pollId={result.pollId} options={options} onConfirmed={refreshAfterVote} />
          </div>
          <Tally options={options} stale={stale} total={total} />
        </div>
      </PollShell>
    );
  }

  return (
    <PollShell>
      <div className="panel-body">
        {!result && <h1 role="status">Loading poll…</h1>}
        {result?.kind === "unavailable" && <h1>This poll is unavailable.</h1>}
        {result?.kind === "failed" && (
          <>
            <h1 className="heading">Poll unavailable</h1>
            <Notice tone="bad">Couldn&apos;t load the poll. Try again.</Notice>
            <div className="actions"><button tabIndex={0} type="button" className="button primary" onClick={retry}>Retry</button></div>
          </>
        )}
      </div>
    </PollShell>
  );
}
