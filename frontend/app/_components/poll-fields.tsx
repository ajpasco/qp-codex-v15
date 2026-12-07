import { useLayoutEffect, useRef, useState } from "react";

import { fieldMessage, validateBallot, type Ballot, type BallotErrors } from "../../lib/polls";
import { Icon } from "./poll-shell";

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

export function usePollFields(initial: Ballot = { question: "", options: ["", ""] }) {
  const [question, setQuestion] = useState(initial.question);
  const [options, setOptions] = useState<OptionField[]>(() =>
    initial.options.map((text, index) => ({ id: index, text })),
  );
  const nextOption = useRef(initial.options.length);
  const [errors, setErrors] = useState<BallotErrors>({});
  const ballot = { question, options: options.map((option) => option.text) };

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

  function showErrors(issues: BallotErrors) {
    setErrors(issues);
    const firstInvalid = Object.keys(issues).find((key) =>
      key === "question" || key === "options" || key.startsWith("options."));
    if (!firstInvalid) return false;
    const id = firstInvalid === "options" ? "option-0" : firstInvalid.replace("options.", "option-");
    document.getElementById(id)?.focus();
    return true;
  }

  function validate() {
    return !showErrors(validateBallot(ballot));
  }

  return {
    question, setQuestion, options, changeOption, addOption, removeOption,
    ballot, errors, setErrors, showErrors, validate,
  };
}

export function PollFields({ fields, readOnly, focusOnOptionChange = false }: {
  fields: ReturnType<typeof usePollFields>;
  readOnly: boolean;
  focusOnOptionChange?: boolean;
}) {
  const { question, setQuestion, options, changeOption, addOption, removeOption, errors } = fields;
  const pendingFocus = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    document.getElementById(`option-${pendingFocus.current}`)?.focus();
    pendingFocus.current = null;
  }, [options]);

  function addAndFocus() {
    if (focusOnOptionChange) pendingFocus.current = options.length;
    addOption();
  }

  function removeAndFocus(id: number, index: number) {
    if (focusOnOptionChange) pendingFocus.current = Math.min(index, options.length - 2);
    removeOption(id);
  }

  return (
    <>
      <PollField
        id="question" label="Question" hint="question-hint" placeholder="What would you like to ask?"
        value={question} error={fieldMessage("question", errors.question)} readOnly={readOnly} onChange={setQuestion}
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
                value={option.text} error={fieldMessage("option", errors[`options.${index}`])} readOnly={readOnly}
                onChange={(value) => changeOption(option.id, value)}
              />
              <button
                type="button" tabIndex={0} className="button icon-button" aria-label={`Remove option ${index + 1}`}
                disabled={readOnly || options.length <= 2} onClick={() => removeAndFocus(option.id, index)}
              >
                <Icon name="remove" />
              </button>
            </div>
          ))}
        </div>
        <div className="option-actions">
          <button tabIndex={0} type="button" className="button compact" disabled={readOnly || options.length >= 5} onClick={addAndFocus}>
            <Icon name="plus" />Add option
          </button>
          {options.length === 2 && <p className="hint">Minimum of 2 options</p>}
          {options.length === 5 && <p className="hint">Maximum of 5 options</p>}
        </div>
      </fieldset>
    </>
  );
}
