"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { loadCreatorProof } from "../../../lib/poll-storage";
import {
  deletePoll, loadPoll, type LoadResult, POLL_REFRESH_MS, POLL_REQUEST_DEADLINE_MS, privateToken,
} from "../../../lib/polls";
import { Notice, PollShell, UnavailablePoll } from "../../_components/poll-shell";
import { DeletePoll } from "./delete-poll";
import { PollView } from "./poll-view";

type DeleteTarget = { pollId: string; proof: string };
type Deletion =
  | (DeleteTarget & { kind: "confirm" })
  | (DeleteTarget & { kind: "failed"; key: string; dismissed: boolean })
  | { kind: "pending" | "deleted" };

export function PublicPoll({ pollId }: { pollId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [stale, setStale] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  const lastSuccess = useRef<{ revision: number; receivedAt: number } | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const deleteRequest = useRef<AbortController | null>(null);

  useEffect(() => () => deleteRequest.current?.abort(), []);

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

    controller.signal.addEventListener("abort", () => {
      window.clearInterval(refreshTimer);
      window.clearTimeout(staleTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }, { once: true });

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
        controller.abort();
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
    return () => controller.abort();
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

  const closeDeletionOnProofLoss = useCallback(() => {
    setDeletion((current) => current?.kind === "confirm" || current?.kind === "failed" ? null : current);
  }, []);

  function openDeletion(pollId: string, proof: string) {
    setDeletion((current) => {
      if (current?.kind === "failed" && current.pollId === pollId && current.proof === proof) {
        return { ...current, dismissed: false };
      }
      return { kind: "confirm", pollId, proof };
    });
  }

  async function confirmDeletion() {
    if (deleteRequest.current || (deletion?.kind !== "confirm" && deletion?.kind !== "failed")) return;
    const { pollId, proof } = deletion;
    const key = deletion.kind === "failed" ? deletion.key : privateToken();
    const controller = new AbortController();
    deleteRequest.current = controller;
    const deadline = performance.now() + POLL_REQUEST_DEADLINE_MS;
    setDeletion({ kind: "pending" });

    const retained = await loadCreatorProof(pollId);
    if (controller.signal.aborted) return;
    if (retained !== undefined && retained !== proof) {
      deleteRequest.current = null;
      setDeletion(null);
      return;
    }
    const deleted = retained === proof && await deletePoll(pollId, proof, key, controller.signal, deadline);
    if (controller.signal.aborted) return;
    deleteRequest.current = null;
    if (deleted) {
      activeRead.current?.abort();
      setResult({ kind: "unavailable" });
      setDeletion({ kind: "deleted" });
    } else {
      setDeletion({ kind: "failed", pollId, proof, key, dismissed: false });
    }
  }

  const hasPoll = result?.kind === "loaded";

  function cancelDeletion() {
    if (!hasPoll) return;
    // Cancel can return to the ballot while the last snapshot still shows a live poll.
    // Keep a failed attempt so a later 404 can return the creator to its retry.
    setDeletion((current) => {
      if (current?.kind === "failed") return { ...current, dismissed: true };
      return current?.kind === "confirm" ? null : current;
    });
  }

  const hideDeletion = (deletion?.kind === "confirm" && !hasPoll) ||
    (deletion?.kind === "failed" && deletion.dismissed && hasPoll);
  const deleteScreen = hideDeletion ? null : deletion;
  if (hasPoll || deleteScreen) {
    return (
      <>
        {hasPoll && (
          <div hidden={deleteScreen !== null}>
            <PollView pollId={result.pollId} snapshot={result.snapshot} stale={stale} onRefresh={refresh}
              deleting={deleteScreen !== null} onDelete={openDeletion} onProofLost={closeDeletionOnProofLoss}
            />
          </div>
        )}
        {deleteScreen && (
          <DeletePoll status={deleteScreen.kind} onConfirm={confirmDeletion}
            onCancel={hasPoll ? cancelDeletion : undefined} />
        )}
      </>
    );
  }

  return (
    <PollShell>
      {result?.kind === "unavailable" ? <UnavailablePoll /> : <div className="panel-body">
        {!result && <h1 role="status">Loading poll…</h1>}
        {result?.kind === "failed" && (
          <>
            <h1 className="heading">Poll unavailable</h1>
            <Notice tone="bad">Couldn&apos;t load the poll. Try again.</Notice>
            <div className="actions"><button tabIndex={0} type="button" className="button primary" onClick={retry}>Retry</button></div>
          </>
        )}
      </div>}
    </PollShell>
  );
}
