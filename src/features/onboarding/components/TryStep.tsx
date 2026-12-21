const PROMPTS = ["What is taking up space here?", "Which programs use the most memory?", "What is in this folder?"];

interface TryStepProps {
  onTry: (prompt: string) => void;
  onDone: () => void;
  onTour: () => void;
}

/** A few requests that only look at things. A click asks for real. */
export function TryStep({ onTry, onDone, onTour }: TryStepProps) {
  return (
    <>
      <p>Choose one and Tron starts on it. Or type a command or a request of your own.</p>
      <ul className="setup-prompts">
        {PROMPTS.map((prompt) => (
          <li key={prompt}>
            <button type="button" onClick={() => onTry(prompt)}>
              {prompt}
              <span>Ask</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="setup-actions">
        <button type="button" className="button" data-kind="primary" data-testid="onboarding-done" onClick={onDone}>
          Start
        </button>
        <button type="button" className="button" data-kind="ghost" onClick={onTour}>
          Show me around
        </button>
      </div>
    </>
  );
}
