import * as Popover from "@radix-ui/react-popover";
import type { AgentTodo } from "../../../types";
import { Mark } from "./ThreadParts";
import { fadesOut } from "../../../utils/glide";

const SAID = { completed: "Done", in_progress: "Now", pending: "To do" };

export function PlanRows({ todos }: { todos: AgentTodo[] }) {
  return (
    <ol className="plan" aria-label="Plan">
      {todos.map((todo, i) => (
        <li key={i} data-status={todo.status}>
          <Mark state={todo.status === "completed" ? "done" : ""} />
          <span>{todo.content}</span>
          <span className="sr-only">{SAID[todo.status]}</span>
        </li>
      ))}
    </ol>
  );
}

/** Keeps the plan at hand while its rows are scrolled away. */
export function PinnedPlan({ todos }: { todos: AgentTodo[] }) {
  const current = todos.findIndex((t) => t.status === "in_progress");
  const next = current >= 0 ? current : todos.findIndex((t) => t.status === "pending");
  const at = next >= 0 ? next : todos.length - 1;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="plan-pinned" data-testid="agent-active-plan">
          <span>{at + 1} of {todos.length}</span>
          <span>{todos[at].content}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={fadesOut} className="plan-pop tron-pop" align="start" sideOffset={4} collisionPadding={8}>
          <PlanRows todos={todos} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
