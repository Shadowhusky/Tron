import { useEffect, useState } from "react";
import { Columns2, Copy, Eye, FileText, FolderOpen } from "lucide-react";
import { useLayout } from "../../contexts/LayoutContext";
import { isTextFile } from "../../features/files/fileText";
import { requestEditorReveal } from "../../services/editorReveal";
import { writeClipboardText } from "../../utils/clipboard";
import { LOCAL_MACHINE, machineKey } from "../../utils/machines";
import { openOutside } from "../../utils/openOutside";
import { abbreviateHome, isElectronApp, isMacOS } from "../../utils/platform";
import { Menu, MenuItem, MenuNote, MenuRule } from "../ui/Menu";

interface ClickedFile {
  filePath: string;
  /** Other files that the text can mean as well. */
  others?: string[];
  x: number;
  y: number;
  isDirectory: boolean;
  sourceSessionId: string;
  line?: number;
  col?: number;
}

/** From the folder of the session, or from the home folder. */
const shortPath = (path: string, cwd = "") => (cwd && /^[\\/]./.test(path.slice(cwd.length)) && path.startsWith(cwd) ? path.slice(cwd.length + 1) : abbreviateHome(path));

/** What all of these paths begin with, up to a slash. */
function commonFolder([first, ...others]: string[]): string {
  let end = 0;
  for (let at = 0; at < first.length && others.every((path) => path[at] === first[at]); at++) if (/[\\/]/.test(first[at])) end = at + 1;
  return first.slice(0, end);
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

  const edit = (open: typeof openEditorTab) => () => {
    if (file!.line) requestEditorReveal(file!.filePath, file!.line);
    open(file!.filePath, file!.sourceSessionId);
  };
  const reveal = () => void openOutside(file!.filePath, file!.isDirectory ? "open" : "show");
  const isHere = machineKey(sessions.get(file?.sourceSessionId ?? "")) === LOCAL_MACHINE;
  const position = [file?.line, file?.line && file.col].filter(Boolean).join(":");

  const near = commonFolder([file?.filePath ?? "", ...(file?.others ?? [])]);

  if (file?.others?.length) {
    return (
      <Menu label="Which file" point={file} onOpenChange={(open) => !open && setFile(null)}>
        <MenuNote>{file.others.length + 1} files fit</MenuNote>
        <MenuRule />
        {[file.filePath, ...file.others].map((path) => (
          <MenuItem key={path} icon={FileText} onSelect={() => requestAnimationFrame(() => setFile({ ...file, filePath: path, others: undefined }))}>
            {path.slice(near.length)}
          </MenuItem>
        ))}
      </Menu>
    );
  }
  return (
    <Menu label="File" point={file} onOpenChange={(open) => !open && setFile(null)}>
      <MenuNote>{file && shortPath(file.filePath, sessions.get(file.sourceSessionId)?.cwd)}{position && `:${position}`}</MenuNote>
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
