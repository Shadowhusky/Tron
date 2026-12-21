type Message = unknown;
type Channel = {
  send?(message: Message, done: (error: Error | null) => void): unknown;
  on(event: "message", heard: (message: Message) => void): unknown;
  on(event: "disconnect", heard: () => void): unknown;
};
type Answers = Record<string, (data: never) => unknown>;
type Ask = <T = void>(what: string, data?: unknown) => Promise<T>;
declare const channel: {
  connect(channel: Channel, answers: Answers): Ask;
};
declare namespace channel {
  type Asking = Ask;
}
export = channel;
