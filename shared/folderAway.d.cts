/** The folder of a session that is not there now. `drive`: what it is on, when that is not connected. */
export interface Away {
  folder: string;
  drive?: string;
}
export function awayFrom(folder: string): Promise<Away | null>;
