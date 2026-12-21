/** Changes the text the way typing would, so undo keeps working. */
export function replaceText(field: HTMLTextAreaElement, start: number, end: number, text: string) {
  field.focus();
  field.setSelectionRange(start, end);
  document.execCommand(text ? "insertText" : "delete", false, text);
}

export const atEnd = (field: HTMLTextAreaElement) =>
  field.selectionStart === field.value.length && field.selectionEnd === field.value.length;

export const onFirstLine = (field: HTMLTextAreaElement) => !field.value.slice(0, field.selectionStart).includes("\n");

export const onLastLine = (field: HTMLTextAreaElement) => !field.value.slice(field.selectionEnd).includes("\n");

/** The editing keys of a shell: ^A, ^E, ^U, ^K and ^W. */
export function shellEditing(field: HTMLTextAreaElement, key: string): boolean {
  const { value, selectionStart: caret } = field;
  const start = value.lastIndexOf("\n", caret - 1) + 1;
  const after = value.indexOf("\n", caret);
  const end = after < 0 ? value.length : after;
  switch (key) {
    case "a":
      field.setSelectionRange(start, start);
      return true;
    case "e":
      field.setSelectionRange(end, end);
      return true;
    case "u":
      if (caret > start) replaceText(field, start, caret, "");
      return true;
    case "k":
      if (end > caret) replaceText(field, caret, end, "");
      return true;
    case "w": {
      const word = /\S+\s*$/.exec(value.slice(start, caret));
      if (word) replaceText(field, caret - word[0].length, caret, "");
      return true;
    }
    default:
      return false;
  }
}
