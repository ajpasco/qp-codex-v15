"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  formatCount, formatTotal, loadPoll, type LoadResult, POLL_REFRESH_MS, type PollSnapshot,
} from "../../../lib/polls";
import { Notice, PollShell } from "../../_components/poll-shell";
import styles from "./public-poll.module.css";
import { VotingBallot } from "./voting-ballot";

const TALLY_FRESHNESS_MS = 10_000;

function Tally({ options, stale }: Pick<PollSnapshot, "options"> & { stale: boolean }) {
  const total = options.reduce((sum, option) => sum + option.count, 0);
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
      if (lastSuccess.current && document.visibilityState === "visible") {
        refreshTimer = window.setInterval(() => { void readSnapshot(); }, POLL_REFRESH_MS);
      }
    }

    function onVisibilityChange() {
      scheduleRefresh();
      if (lastSuccess.current && document.visibilityState === "visible") {
        updateStaleness();
        void readSnapshot();
      }
    }

    async function readSnapshot() {
      if (controller.signal.aborted) return;
      const response = await loadPoll(pollId, controller.signal);
      if (controller.signal.aborted) return;

      const previous = lastSuccess.current;
      if (response.kind === "unavailable" || (response.kind === "failed" && !previous)) {
        stop();
        setResult(response);
        return;
      }
      if (response.kind !== "loaded") return;
      const { revision } = response.snapshot;
      if (previous && revision < previous.revision) return;

      lastSuccess.current = { revision, receivedAt: performance.now() };
      if (!previous || revision > previous.revision) setResult(response);
      updateStaleness();
      if (!previous) scheduleRefresh();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    scheduleRefresh();
    updateStaleness();
    void readSnapshot();
    return stop;
  }, [pollId, attempt]);

  const refreshAfterVote = useCallback(() => {
    if (activeRead.current?.signal.aborted) return;
    activeRead.current?.abort();
    setAttempt((previous) => previous + 1);
  }, []);

  function retry() {
    activeRead.current?.abort();
    setResult(null);
    setAttempt((previous) => previous + 1);
  }

  if (result?.kind === "loaded") {
    const { question, options } = result.snapshot;
    return (
      <PollShell wide>
        <div className="panel-body split">
          <div>
            <h1 className="question">{question}</h1>
            <VotingBallot pollId={result.pollId} options={options} onConfirmed={refreshAfterVote} />
          </div>
          <Tally options={options} stale={stale} />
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
