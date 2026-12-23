import { createContext } from "react";
import type { Need } from "./draft";

/** The field that keeps a form from being used. It is marked until somebody types there. */
export const Missing = createContext<Need | undefined>(undefined);
