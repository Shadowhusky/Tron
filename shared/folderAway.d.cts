/** The folder of a session that is not there now. `drive`: what it is on, when that is not connected. `isClosed`: it is there, but nobody lets Tron in. */
export interface Away {
  folder: string;
  drive?: string;
  isClosed?: boolean;
}
export function awayFrom(folder: string): Promise<Away | null>;
