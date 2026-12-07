import { type FormEvent, useEffect, useRef, useState } from "react";

import { loadCreatorProof } from "../../../lib/poll-storage";
import { POLL_REQUEST_DEADLINE_MS, type PollSnapshot, savePollEdit } from "../../../lib/polls";
import { PollFields, usePollFields } from "../../_components/poll-fields";
import { Notice } from "../../_components/poll-shell";

export const editingClosed = "Editing is closed because voting has started.";

export function EditPoll({ pollId, creatorProof, initial, votingStarted, onSaved, onClosed, onConflict, onProofLost, onCancel }: {
  pollId: string;
  creatorProof: string;
  initial: PollSnapshot;
  votingStarted: boolean;
  onSaved: (snapshot: PollSnapshot) => void;
  onClosed: () => void;
  onConflict: () => void;
  onProofLost: () => void;
  onCancel: () => void;
}) {
  const fields = usePollFields({ question: initial.question, options: initial.options.map(({ label }) => label) });
  const [baseRevision, setBaseRevision] = useState(initial.revision);
  const [submission, setSubmission] = useState<"idle" | "saving" | "failed" | "closed" | "conflict">("idle");
  const heading = useRef<HTMLHeadingElement>(null);
  const message = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const saving = submission === "saving";
  const closed = submission === "closed" || (votingStarted && !saving);
  const conflict = submission === "conflict";
  const failed = submission === "failed";

  useEffect(() => {
    heading.current?.focus();
    return () => active.current?.abort();
  }, []);

  useEffect(() => {
    if (closed || conflict || failed) message.current?.focus();
  }, [closed, conflict, failed]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || closed) return;
    if (!fields.validate()) return;

    const request = new AbortController();
    const deadline = performance.now() + POLL_REQUEST_DEADLINE_MS;
    active.current = request;
    setSubmission("saving");
    const proof = await loadCreatorProof(pollId);
    if (request.signal.aborted) return;
    if (proof === undefined) {
      active.current = null;
      setSubmission("failed");
      return;
    }
    if (proof !== creatorProof) {
      onProofLost();
      return;
    }
    const result = await savePollEdit(pollId, proof, fields.ballot, baseRevision, request.signal, deadline);
    if (request.signal.aborted) return;
    active.current = null;

    switch (result.kind) {
      case "saved":
        onSaved(result.snapshot);
        break;
      case "closed":
        setSubmission("closed");
        onClosed();
        break;
      case "conflict":
        setBaseRevision(result.revision);
        setSubmission("conflict");
        onConflict();
        break;
      case "proof_required":
        onProofLost();
        break;
      case "invalid":
        setSubmission(fields.showErrors(result.errors) ? "idle" : "failed");
        break;
      case "failed":
        setSubmission("failed");
        break;
    }
  }

  const readOnly = saving || closed;
  return (
    <div className="panel-body">
      <h1 className="heading" tabIndex={-1} ref={heading}>Edit poll</h1>
      <form className="form-layout" noValidate onSubmit={submit} aria-busy={saving}>
        {(closed || conflict || failed) && (
          <div tabIndex={-1} ref={message}>
            {closed && <Notice tone="warn">{editingClosed}</Notice>}
            {!closed && conflict && (
              <Notice tone="bad">
                Couldn&apos;t confirm the changes. Try again. This poll changed in another tab.
                Retrying applies this draft to the updated poll.
              </Notice>
            )}
            {!closed && failed && <Notice tone="bad">Couldn&apos;t confirm the changes. Try again.</Notice>}
          </div>
        )}
        <PollFields fields={fields} readOnly={readOnly} focusOnOptionChange />
        <div className="actions">
          <button tabIndex={0} className="button primary" type="submit" disabled={readOnly}>
            {saving ? "Saving…" : conflict && !closed ? "Try again" : "Save changes"}
          </button>
          <button tabIndex={0} type="button" className="button" disabled={saving} onClick={onCancel}>
            {closed ? "Back to poll" : "Cancel"}
          </button>
        </div>
      </form>
    </div>
  );
}
