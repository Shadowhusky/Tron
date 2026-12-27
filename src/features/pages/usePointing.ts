import { useEffect, useRef, useState, type RefObject } from "react";
import { IPC } from "../../constants/ipc";
import { useHandler } from "../../hooks/useHandler";
import type { AttachedImage } from "../../types";
import { isElectronApp } from "../../utils/platform";
import { openPicture } from "../box/pictures";
import type { Mark, Pointed } from "./pointed";

/** Until the ring around what was just pointed at is drawn. */
const DRAWN_MS = 60;
/** Nobody waits longer than that for a picture. */
const PICTURE_MS = 3_000;

const ipc = () => window.electron!.ipcRenderer;

/** A page that hears it answers at once, unless it waits for somebody to point. */
const ANSWER_MS = 3_000;
let asked = 0;
/** A page that Tron has brought to this device listens to it, see server/ports.ts. In the app the main process reaches into any page. */
const askPage = (frame: HTMLIFrameElement, wish: { does: string }) =>
  new Promise((resolve, reject) => {
    const id = ++asked;
    const hear = ({ source, data }: MessageEvent) => source === frame.contentWindow && data?.tron === "pointed" && data.id === id && end(() => resolve(data.answer));
    const end = (how: () => void) => {
      window.removeEventListener("message", hear);
      clearTimeout(late);
      how();
    };
    window.addEventListener("message", hear);
    const late = wish.does === "next" ? undefined : setTimeout(end, ANSWER_MS, () => reject(new Error("The page did not answer.")));
    frame.contentWindow!.postMessage({ tron: "point", id, wish }, new URL(frame.src).origin);
  });

async function pictureOf(frame: HTMLIFrameElement): Promise<AttachedImage | undefined> {
  await new Promise((done) => setTimeout(done, DRAWN_MS));
  const { x, y, width, height } = frame.getBoundingClientRect();
  const png = (await ipc().invoke(IPC.PAGE_PICTURE, { x, y, width, height })) as Uint8Array<ArrayBuffer> | null;
  return png ? (await openPicture(new File([png], "The page.png", { type: "image/png" }))).send() : undefined;
}

/**
 * Pointing at places in the page of a pane: what they are, what somebody says about each of them, and what is being said
 * about the last one. The page draws a ring with a number around each. `loads` counts up whenever the page is another one.
 */
export function usePointing(pane: string, frame: RefObject<HTMLIFrameElement | null>, loads: number) {
  const [isOn, setOn] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);
  /** The same for the page, which asks sooner than anything is drawn. */
  const known = useRef<Mark[]>([]);
  const change = (how: (was: Mark[]) => Mark[]) => setMarks((known.current = how(known.current)));
  const [words, setWords] = useState("");
  /** So often something was pointed at. */
  const [times, setTimes] = useState(0);
  const last = marks.at(-1);
  /** What is typed belongs to the last one. */
  const withWords = (all: Mark[]) => all.map((mark) => (mark.about.n === last?.about.n ? { ...mark, words: words.trim() } : mark));
  const ask = <T,>(does: string, wish: object = {}) => (isElectronApp() ? ipc().invoke(IPC.PAGE_POINT, { pane, does, ...wish }) : askPage(frame.current!, { does, ...wish })) as Promise<T>;

  /** The picture that is being taken. */
  const taking = useRef(Promise.resolve());
  const show = (about: Pointed) => {
    const take = async () => {
      if (!isElectronApp()) return;
      const picture = await pictureOf(frame.current!).catch(() => undefined);
      change((was) => was.map((mark) => (mark.about === about ? { ...mark, picture } : mark)));
    };
    return (taking.current = take());
  };

  const take = useHandler(async ({ touches, ...found }: Pointed & { touches: boolean }) => {
    // Whoever hits the wrong part of something clicks once more, a little beside it.
    const instead = touches && !words.trim() ? last?.about.n : undefined;
    if (instead !== undefined) await ask("take", { n: found.n, over: instead });
    const about = { ...found, n: instead ?? found.n };
    change((was) => [...withWords(was).filter((mark) => mark.about.n !== instead), { about, words: "" }]);
    if (instead === undefined) setWords("");
    setTimes((n) => n + 1);
    await show(about);
  });
  const leave = useHandler(() => setOn(false));
  const next = useHandler(() => ask<(Pointed & { touches: boolean }) | null>("next", { n: Math.max(0, ...known.current.map(({ about }) => about.n)) + 1, last: known.current.at(-1)?.about.n }));

  useEffect(() => {
    if (!isOn) return;
    let isOver = false;
    const look = getComputedStyle(frame.current!);
    const colours = { colour: look.getPropertyValue("--fill"), on: look.getPropertyValue("--on-fill") };
    void (async () => {
      try {
        await ask("start", { ...colours, marks: known.current.map(({ about: { n, selector } }) => ({ n, selector })) });
      } catch {
        if (isOver) return;
        window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "This page lets nobody point at it." } }));
        return leave();
      }
      while (!isOver) {
        const found = await next();
        if (isOver) return;
        if (!found) return leave();
        await take(found);
      }
    })().catch(() => {});
    return () => {
      isOver = true;
      void ask("stop").catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOn, loads]);

  return {
    isOn,
    toggle: () => setOn((on) => !on),
    leave,
    marks,
    times,
    words,
    setWords,
    /** The part around the last one, or back to what is inside. */
    wider: async (by: 1 | -1) => {
      const about = last && (await ask<Pointed | null>("wider", { n: last.about.n, by }));
      if (!about) return;
      change((was) => was.map((mark) => (mark.about.n === about.n ? { ...mark, about } : mark)));
      await show(about);
    },
    remove: (n: number) => {
      void ask("drop", { n });
      if (n === last?.about.n) setWords(marks.at(-2)?.words ?? "");
      change((was) => was.filter(({ about }) => about.n !== n));
    },
    /** All of them, with what is being said now and with their pictures. */
    said: async () => {
      await Promise.race([taking.current, new Promise((late) => setTimeout(late, PICTURE_MS))]);
      return withWords(known.current);
    },
    empty: () => {
      for (const { about } of marks) void ask("drop", { n: about.n });
      change(() => []);
      setWords("");
    },
  };
}
