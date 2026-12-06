"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  loadPoll, type LoadResult, POLL_REFRESH_MS, POLL_REQUEST_DEADLINE_MS,
} from "../../../lib/polls";
import { Notice, PollShell } from "../../_components/poll-shell";
import { PollView } from "./poll-view";

export function PublicPoll({ pollId }: { pollId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [stale, setStale] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  const lastSuccess = useRef<{ revision: number; receivedAt: number } | null>(null);

  const applySnapshot = useCallback((response: Extract<LoadResult, { kind: "loaded" }>) => {
    const previous = lastSuccess.current;
    const { revision } = response.snapshot;
    if (previous && revision < previous.revision) return false;
    lastSuccess.current = { revision, receivedAt: performance.now() };
    if (!previous || revision > previous.revision) setResult(response);
    return true;
  }, []);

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
      const remaining = lastSuccess.current.receivedAt + POLL_REQUEST_DEADLINE_MS - performance.now();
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

      if (response.kind === "unavailable") {
        stop();
        setResult(response);
        return;
      }
      if (response.kind === "failed") {
        // The entry error offers Retry while background reads can still recover this attempt.
        if (entryRead && !lastSuccess.current) setResult(response);
        return;
      }
      if (applySnapshot(response)) updateStaleness();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    scheduleRefresh();
    updateStaleness();
    void readSnapshot(true);
    return stop;
  }, [pollId, attempt, applySnapshot]);

  const refresh = useCallback((snapshot?: Extract<LoadResult, { kind: "loaded" }>) => {
    if (activeRead.current?.signal.aborted) return;
    activeRead.current?.abort();
    if (snapshot && applySnapshot(snapshot)) setStale(false);
    setAttempt((previous) => previous + 1);
  }, [applySnapshot]);

  function retry() {
    const controller = activeRead.current;
    if (!controller || controller.signal.aborted) return;
    controller.abort();
    // A refresh may have queued a successful result while the Retry button was still visible.
    setResult((current) => current?.kind === "failed" ? null : current);
    setAttempt((previous) => previous + 1);
  }

  if (result?.kind === "loaded") {
    return <PollView pollId={result.pollId} snapshot={result.snapshot} stale={stale} onRefresh={refresh} />;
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
