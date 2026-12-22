import { Check } from "lucide-react";
import type { AIConfig } from "../../../types";
import { useProviderTest } from "../useProviderTest";

/** One real message, and a place for the answer that is there before it arrives. */
export function ProviderTest({ config }: { config: AIConfig }) {
  const { result, start, stop } = useProviderTest(config);
  const asking = result.state === "asking";
  return (
    <>
      <button type="button" className="button provider-ask" data-testid="test-connection-button" onClick={() => (asking ? stop() : void start())}>
        <span data-shown={!asking || undefined}>
          <span className="provider-ask-long">Send a test message</span>
          <span className="provider-ask-short" aria-hidden>Test</span>
        </span>
        <span data-shown={asking || undefined}>Stop</span>
      </button>
      <p className="provider-result" role="status" data-testid="test-status" data-state={result.state}>
        {asking && (
          <>
            <i className="spinner" aria-hidden />
            {result.seconds ? `Waiting for a reply, ${result.seconds} s` : "Waiting for a reply"}
          </>
        )}
        {result.state === "replied" && (
          <>
            <Check aria-hidden />
            {`Replied in ${result.seconds.toFixed(1)} s`}
          </>
        )}
        {result.state === "failed" && (
          <>
            <i className="problem" aria-hidden />
            <span>{result.message}</span>
          </>
        )}
      </p>
    </>
  );
}
