import { useEffect, useState } from "react";
import { Columns2, Copy, Eye, FileText, FolderOpen } from "lucide-react";
import { useLayout } from "../../contexts/LayoutContext";
import { requestEditorReveal } from "../../services/editorReveal";
import { writeClipboardText } from "../../utils/clipboard";
import { LOCAL_MACHINE, machineKey } from "../../utils/machines";
import { isElectronApp, isMacOS } from "../../utils/platform";
import { isTextFile } from "../../utils/terminalLinks";
import { Menu, MenuItem, MenuNote, MenuRule } from "../ui/Menu";

interface ClickedFile {
  filePath: string;
  displayPath: string;
  x: number;
  y: number;
  isDirectory: boolean;
  sourceSessionId: string;
  line?: number;
  col?: number;
}

/** What to do with a file path clicked in a terminal or an answer. */
export function FileMenu() {
  const { sessions, openEditorTab, openEditorSplit } = useLayout();
  const [file, setFile] = useState<ClickedFile | null>(null);

  useEffect(() => {
    const onClick = (e: Event) => {
      const { detail } = e as CustomEvent;
      if (detail?.filePath) requestAnimationFrame(() => setFile(detail));
    };
    window.addEventListener("tron:fileClicked", onClick);
    return () => window.removeEventListener("tron:fileClicked", onClick);
  }, []);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const { filePath, sourceSessionId } = (e as CustomEvent).detail;
      if (filePath) openEditorTab(filePath, sourceSessionId);
    };
    window.addEventListener("tron:openEditorTab", onOpen);
    return () => window.removeEventListener("tron:openEditorTab", onOpen);
  }, [openEditorTab]);

  const ipc = window.electron?.ipcRenderer;
  const edit = (open: typeof openEditorTab) => () => {
    if (file!.line) requestEditorReveal(file!.filePath, file!.line);
    open(file!.filePath, file!.sourceSessionId);
  };
  const reveal = () => {
    const { filePath, isDirectory } = file!;
    if (isDirectory) void ipc?.invoke("shell.openPath", filePath)?.catch(() => {});
    else ipc?.invoke("shell.showItemInFolder", filePath)?.catch(() => ipc.invoke("shell.openPath", filePath)?.catch(() => {}));
  };
  const isHere = machineKey(sessions.get(file?.sourceSessionId ?? "")) === LOCAL_MACHINE;
  const position = [file?.line, file?.line && file.col].filter(Boolean).join(":");

  return (
    <Menu label="File" point={file} onOpenChange={(open) => !open && setFile(null)}>
      <MenuNote>{file?.displayPath}{position && `:${position}`}</MenuNote>
      <MenuRule />
      {file && !file.isDirectory && isTextFile(file.filePath) && (
        <>
          <MenuItem icon={FileText} onSelect={edit(openEditorTab)}>Edit</MenuItem>
          <MenuItem icon={Columns2} onSelect={edit(openEditorSplit)}>Edit beside this</MenuItem>
        </>
      )}
      {isHere && isElectronApp() && (
        <MenuItem icon={file?.isDirectory ? FolderOpen : Eye} onSelect={reveal}>
          {file?.isDirectory ? "Open folder" : isMacOS() ? "Show in Finder" : "Show in folder"}
        </MenuItem>
      )}
      <MenuItem icon={Copy} onSelect={() => writeClipboardText(file!.filePath)}>Copy path</MenuItem>
    </Menu>
  );
}
