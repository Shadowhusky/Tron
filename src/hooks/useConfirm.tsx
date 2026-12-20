import { useCallback, useState } from "react";
import Modal from "../components/ui/Modal";

interface Question {
  message: string;
  answer: (yes: boolean) => void;
}

/** A question that resolves to yes or no, and the dialog that asks it. */
export function useConfirm() {
  const [question, setQuestion] = useState<Question | null>(null);
  const confirm = useCallback(
    (message: string) => new Promise<boolean>((answer) => setQuestion({ message, answer })),
    [],
  );
  const answer = (yes: boolean) => {
    question?.answer(yes);
    setQuestion(null);
  };
  const dialog = (
    <Modal
      show={!!question}
      onClose={() => answer(false)}
      title={question?.message ?? ""}
      buttons={[
        { label: "Cancel", type: "ghost", onClick: () => answer(false) },
        { label: "Close", type: "primary", onClick: () => answer(true) },
      ]}
    />
  );
  return { confirm, dialog };
}
