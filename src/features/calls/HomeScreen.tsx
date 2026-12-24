import { useEffect, useState } from "react";
import { Share, SquarePlus } from "lucide-react";
import { TronMark } from "../../components/layout/TronMark";
import Modal from "../../components/ui/Modal";
import { IPC } from "../../constants/ipc";
import { showCode } from "../../services/signIn";

/** What iOS shows while the app starts, in the colour of the page. Without a picture it is white. */
function startPicture() {
  const canvas = document.createElement("canvas");
  canvas.width = screen.width * devicePixelRatio;
  canvas.height = screen.height * devicePixelRatio;
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = getComputedStyle(document.documentElement).backgroundColor;
  paint.fillRect(0, 0, canvas.width, canvas.height);
  return Object.assign(document.createElement("link"), { rel: "apple-touch-startup-image", href: canvas.toDataURL() });
}

interface HomeScreenProps {
  show: boolean;
  onClose: () => void;
}

/**
 * How Tron gets onto the home screen of an iPhone or iPad. The app there keeps its own things and would have to sign
 * in, so while this is open the address of the page carries a code, and the icon takes that address along.
 */
export function HomeScreen({ show, onClose }: HomeScreenProps) {
  const [code, setCode] = useState("");
  useEffect(() => {
    if (!show) return;
    let gone = false;
    const { pathname, search } = location;
    const picture = startPicture();
    document.head.append(picture);
    window.electron.ipcRenderer.invoke(IPC.DEVICES_CODE).then(({ code }: { code: string }) => {
      if (gone) return;
      setCode(code);
      history.replaceState(history.state, "", `${pathname}${search}#${code}`);
    }, () => {});
    return () => {
      gone = true;
      picture.remove();
      setCode("");
      history.replaceState(history.state, "", pathname + search);
    };
  }, [show]);

  return (
    <Modal show={show} onClose={onClose} title="Put Tron on your Home Screen" maxWidth="max-w-[420px]" buttons={[{ label: "Done", onClick: onClose }]} testId="home-screen">
      <ol className="home-steps">
        <li>
          <Share aria-hidden />
          <span>Press <b>Share</b> in Safari, in its bar or in the menu beside the address.</span>
        </li>
        <li>
          <SquarePlus aria-hidden />
          <span>Choose <b>Add to Home Screen</b>, which can be under View More, and press <b>Add</b>.</span>
        </li>
        <li>
          <TronMark />
          <span>Open Tron from there and turn notifications on.</span>
        </li>
      </ol>
      <p className="home-code">If it asks for a code, type <code data-testid="home-code">{code && showCode(code)}</code></p>
    </Modal>
  );
}
