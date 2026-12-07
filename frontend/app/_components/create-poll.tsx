"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { canSaveProof, loadCreatorProof, saveCreatorProof } from "../../lib/poll-storage";
import { privateToken, publishPoll, type Publication } from "../../lib/polls";
import { PollFields, usePollFields } from "./poll-fields";
import { Notice, PollShell } from "./poll-shell";
import { SharePoll } from "./share-poll";

const STORAGE_WARNING = "Allow this browser to save site data before publishing if you want to edit or delete this poll.";

export function CreatePoll() {
  const fields = usePollFields();
  const [storage, setStorage] = useState<"checking" | "available" | "blocked">("checking");
  const [sending, setSending] = useState(false);
  const active = useRef(false);
  const [frozen, freeze] = useState<Publication | null>(null);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [share, setShare] = useState<{ path: string; hasProof: boolean } | null>(null);
  const locked = sending || frozen !== null;

  useEffect(() => {
    let current = true;
    void canSaveProof().then((available) => {
      if (current) setStorage((state) => state === "checking" ? (available ? "available" : "blocked") : state);
    });
    return () => { current = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    setFailed(false);

    if (!frozen && !fields.validate()) return;

    active.current = true;
    setSending(true);
    try {
      let publication = frozen;
      if (!publication) {
        const shareId = crypto.randomUUID();
        publication = { payload: { ...fields.ballot, share_id: shareId }, key: privateToken() };
        if (storage !== "blocked") {
          const proof = privateToken();
          if (await saveCreatorProof(shareId, proof)) publication.proof = proof;
          else {
            // Let the creator see the warning before sending a poll without proof.
            setStorage("blocked");
            return;
          }
        }
        freeze(publication);
      }

      const result = await publishPoll(publication);
      if (result.kind === "published") {
        const hasProof = publication.proof !== undefined
          && (await loadCreatorProof(publication.payload.share_id)) === publication.proof;
        setShare({ path: result.path, hasProof });
      }
      if (result.kind === "unavailable") setUnavailable(true);
      if (result.kind === "invalid") {
        fields.setErrors(result.errors);
        setFailed(!Object.keys(result.errors).some((key) => key === "question" || key.startsWith("options")));
        freeze(null);
      }
      if (result.kind === "failed") setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      active.current = false;
      setSending(false);
    }
  }

  return (
    <PollShell>
      {share ? <SharePoll path={share.path} hasProof={share.hasProof} /> : unavailable ? (
        <div className="panel-body"><h1 className="heading">This poll is unavailable.</h1></div>
      ) : (
        <div className="panel-body">
          <h1 className="heading">Create a poll</h1>
          <form className="form-layout" onSubmit={submit} noValidate aria-busy={sending}>
            {failed && <Notice tone="bad">We couldn&apos;t confirm publication. Try again.</Notice>}
            {storage === "blocked" && <Notice tone="warn">{STORAGE_WARNING}</Notice>}
            <PollFields fields={fields} readOnly={locked} />
            <div className="actions">
              <button tabIndex={0} type="submit" className="button primary" disabled={sending}>
                {sending ? "Publishing…" : "Publish poll"}
              </button>
            </div>
          </form>
        </div>
      )}
    </PollShell>
  );
}
