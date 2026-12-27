import { useContext, type ReactNode } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import type { LineColour } from "../../types";
import { spring } from "../../utils/motion";
import { Place, WAYS } from "./noticePlace";

interface NoticeProps {
  name: string;
  text: string;
  colour?: LineColour;
  kind: string;
  onOpen?: () => void;
  onDismiss: () => void;
  counts?: boolean;
  children?: ReactNode;
}

export function Notice({ name, text, colour, kind, onOpen, onDismiss, counts, children }: NoticeProps) {
  const Body = onOpen ? "button" : "div";
  return (
    <motion.div {...WAYS[useContext(Place)]} transition={spring}>
      <div
        className="notice"
        data-line={colour}
        data-kind={kind}
        // A press here leaves the keys where somebody is typing.
        onMouseDown={(e) => e.preventDefault()}
      >
        <Body {...(onOpen && { type: "button", onClick: onOpen })}>
          <i className="dot" aria-hidden />
          <span>
            <b>{name}</b>
            <small aria-live={counts ? "off" : undefined}>{text}</small>
          </span>
        </Body>
        {children}
        <button type="button" className="icon-button" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </button>
      </div>
    </motion.div>
  );
}
