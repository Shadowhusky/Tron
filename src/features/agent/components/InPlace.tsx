import { Component } from "react";

interface InPlaceProps {
  /** Another one each time something comes in above what somebody reads. */
  above: string;
  /** Right before the page has it, and right after. */
  before: () => void;
  after: () => void;
}

/** Hears of a change in the last moment before the page has it, which only a class can. See `useFollow`. */
export class InPlace extends Component<InPlaceProps> {
  getSnapshotBeforeUpdate({ above }: InPlaceProps) {
    if (above !== this.props.above) this.props.before();
    return null;
  }

  componentDidUpdate({ above }: InPlaceProps) {
    if (above !== this.props.above) this.props.after();
  }

  render() {
    return null;
  }
}
