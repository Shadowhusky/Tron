import type { Block } from "../../services/blocks";
import { cleanContextForAI } from "../../utils/contextCleaner";
import { outputOf } from "./commandLines";

/** What a command has printed, as somebody reads it. */
export const printedText = (sessionId: string, block: Block): string => outputOf(sessionId, block.id) || cleanContextForAI(block.output);
