"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { canSaveProof, saveCreatorProof } from "../../lib/poll-storage";
import { fieldMessage, privateToken, publishPoll, validateBallot, type BallotErrors, type Publication } from "../../lib/polls";
import { Icon, Notice, PollShell } from "./poll-shell";
import { SharePoll } from "./share-poll";

const STORAGE_WARNING = "Allow this browser to save site data before publishing if you want to edit or delete this poll.";

type OptionField = { id: number; text: string };

function PollField({
  id, label, hint, placeholder, value, error, readOnly, onChange,
}: {
  id: string;
  label: string;
  hint: string;
  placeholder: string;
  value: string;
  error?: string;
  readOnly: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {id === "question" && <p className="field-help" id={hint}>Required · One line · Up to 200 characters</p>}
      <textarea
        id={id}
        rows={1}
        required
        placeholder={placeholder}
        value={value}
        readOnly={readOnly}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${hint} ${id}-error` : hint}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <p className="error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}

export function CreatePoll() {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<OptionField[]>([{ id: 1, text: "" }, { id: 2, text: "" }]);
  const nextOption = useRef(3);
  const [errors, setErrors] = useState<BallotErrors>({});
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

  function changeOption(id: number, text: string) {
    setOptions((items) => items.map((option) => option.id === id ? { ...option, text } : option));
  }

  function addOption() {
    const id = nextOption.current++;
    setOptions((items) => [...items, { id, text: "" }]);
    setErrors({});
  }

  function removeOption(id: number) {
    setOptions((items) => items.filter((option) => option.id !== id));
    setErrors({});
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    setFailed(false);

    const payload = { question, options: options.map((option) => option.text) };
    if (!frozen) {
      const issues = validateBallot(payload);
      setErrors(issues);
      if (Object.keys(issues).length) {
        const firstInvalid = Object.keys(issues)[0];
        const id = firstInvalid === "question" ? "question" : firstInvalid.replace("options.", "option-");
        document.getElementById(id)?.focus();
        return;
      }
    }

    active.current = true;
    setSending(true);
    try {
      let publication = frozen;
      if (!publication) {
        const shareId = crypto.randomUUID();
        publication = { payload: { ...payload, share_id: shareId }, key: privateToken() };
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
      if (result.kind === "published") setShare({ path: result.path, hasProof: Boolean(publication.proof) });
      if (result.kind === "unavailable") setUnavailable(true);
      if (result.kind === "invalid") {
        setErrors(result.errors);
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
            <PollField
              id="question" label="Question" hint="question-hint" placeholder="What would you like to ask?"
              value={question} error={fieldMessage("question", errors.question)} readOnly={locked} onChange={setQuestion}
            />
            <fieldset aria-describedby="options-hint">
              <legend>Options</legend>
              <p className="field-help" id="options-hint">Two to five options. Each is required, one line, up to 80 characters.</p>
              {errors.options && <p className="error">Enter two to five options.</p>}
              <div className="option-fields">
                {options.map((option, index) => (
                  <div className="field-row" key={option.id}>
                    <PollField
                      id={`option-${index}`} label={`Option ${index + 1}`} hint="options-hint" placeholder="Enter an option"
                      value={option.text} error={fieldMessage("option", errors[`options.${index}`])} readOnly={locked}
                      onChange={(value) => changeOption(option.id, value)}
                    />
                    <button
                      type="button" tabIndex={0} className="button icon-button" aria-label={`Remove option ${index + 1}`}
                      disabled={locked || options.length <= 2} onClick={() => removeOption(option.id)}
                    >
                      <Icon name="remove" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="option-actions">
                <button tabIndex={0} type="button" className="button compact" disabled={locked || options.length >= 5} onClick={addOption}>
                  <Icon name="plus" />Add option
                </button>
                {options.length === 2 && <p className="hint">Minimum of 2 options</p>}
                {options.length === 5 && <p className="hint">Maximum of 5 options</p>}
              </div>
            </fieldset>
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
