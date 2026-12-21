import { Component, type ReactNode } from "react";
import { noteTrouble } from "../../services/trouble";

interface Props {
  /** Named in the trouble log. */
  name: string;
  /** What shows instead, with a way to draw it once more. */
  fallback: (retry: () => void) => ReactNode;
  children: ReactNode;
}

/** Keeps a part that cannot be drawn from taking the rest of the window with it. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    noteTrouble(`${this.props.name} could not be drawn`, error, info.componentStack);
  }

  retry = () => this.setState({ failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children;
  }
}
