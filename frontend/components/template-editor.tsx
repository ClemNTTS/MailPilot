"use client";

import { GripVertical } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import { Label } from "@/components/ui/label";
import {
  preview,
  replyVariables,
  segments,
  type TemplateVariable,
} from "@/lib/template-vars";
import { cn } from "@/lib/utils";

const MIME = "application/x-mailpilot-variable";
const chipClass =
  "mx-0.5 inline-flex items-center rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 align-baseline text-xs font-medium text-primary select-none";

function chip(variable: TemplateVariable): HTMLSpanElement {
  const node = document.createElement("span");
  node.contentEditable = "false";
  node.dataset.variable = variable.key;
  node.className = chipClass;
  node.textContent = variable.label;
  return node;
}

/** Rebuilds the editable area from the stored text, blocks included. */
function render(
  root: HTMLElement,
  value: string,
  variables: TemplateVariable[],
) {
  root.replaceChildren();
  for (const part of segments(value, variables)) {
    if (part.type === "variable") {
      root.append(chip(part.variable));
      continue;
    }
    part.text.split("\n").forEach((line, index) => {
      if (index > 0) root.append(document.createElement("br"));
      if (line) root.append(document.createTextNode(line));
    });
  }
}

/** Reads the editable area back into the stored text. */
function read(root: Node): string {
  let text = "";
  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? "";
    else if (node instanceof HTMLElement) {
      if (node.dataset.variable) text += `{{${node.dataset.variable}}}`;
      else if (node.tagName === "BR") text += "\n";
      else text += (text && !text.endsWith("\n") ? "\n" : "") + read(node);
    }
  });
  return text;
}

// A browser keeps a placeholder line break at the end of an editable area.
const stored = (root: HTMLElement) => read(root).replace(/\n+$/, "");

function TemplateField({
  id,
  name,
  label,
  value,
  variables,
  multiline,
  disabled,
  onChange,
  onFocusField,
}: {
  id: string;
  name?: string;
  label: string;
  value: string;
  /** The blocks, named in the language of the screens. */
  variables: TemplateVariable[];
  multiline?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  onFocusField: (insert: (variable: TemplateVariable) => void) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<Range | null>(null);
  const [over, setOver] = useState(false);

  const shown = useRef(variables);
  useEffect(() => {
    // A change of language renames the blocks already in the text.
    const renamed = shown.current !== variables;
    shown.current = variables;
    if (
      root.current &&
      (renamed || stored(root.current) !== value.replace(/\n+$/, ""))
    )
      render(root.current, value, variables);
  }, [value, variables]);

  const emit = () => root.current && onChange(stored(root.current));
  const remember = () => {
    const selection = window.getSelection();
    if (selection?.rangeCount && root.current?.contains(selection.anchorNode))
      caret.current = selection.getRangeAt(0).cloneRange();
  };
  const insertAt = (range: Range | null, variable: TemplateVariable) => {
    if (!root.current || disabled) return;
    const target =
      range && root.current.contains(range.startContainer) ? range : null;
    const node = chip(variable);
    if (target) {
      target.deleteContents();
      target.insertNode(node);
    } else root.current.append(node);
    const after = document.createRange();
    after.setStartAfter(node);
    after.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(after);
    caret.current = after;
    root.current.focus();
    emit();
  };
  const insert = (variable: TemplateVariable) =>
    insertAt(caret.current, variable);

  return (
    <div className="flex flex-col gap-2">
      <Label asChild>
        <span>{label}</span>
      </Label>
      <div
        ref={root}
        id={id}
        role="textbox"
        aria-label={name ? `${label} ${name}` : label}
        aria-multiline={Boolean(multiline)}
        aria-disabled={disabled}
        contentEditable={!disabled}
        suppressContentEditableWarning
        className={cn(
          "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm whitespace-pre-wrap outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          multiline ? "min-h-36" : "min-h-9",
          disabled && "cursor-not-allowed opacity-60",
          over && "border-primary ring-3 ring-primary/30",
        )}
        onInput={emit}
        onFocus={() => onFocusField(insert)}
        onKeyUp={remember}
        onMouseUp={remember}
        onBlur={remember}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (multiline) document.execCommand("insertLineBreak");
        }}
        onPaste={(event) => {
          event.preventDefault();
          const text = event.clipboardData.getData("text/plain");
          document.execCommand(
            "insertText",
            false,
            multiline ? text : text.replace(/\s*\n\s*/g, " "),
          );
        }}
        onDragOver={(event) => {
          if (disabled || !event.dataTransfer.types.includes(MIME)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          const key = event.dataTransfer.getData(MIME);
          const variable = variables.find((item) => item.key === key);
          setOver(false);
          if (!variable) return;
          event.preventDefault();
          const point = document as Document & {
            caretPositionFromPoint?: (
              x: number,
              y: number,
            ) => { offsetNode: Node; offset: number } | null;
          };
          let range: Range | null = null;
          const position = point.caretPositionFromPoint?.(
            event.clientX,
            event.clientY,
          );
          if (position) {
            range = document.createRange();
            range.setStart(position.offsetNode, position.offset);
            range.collapse(true);
          } else if (document.caretRangeFromPoint)
            range = document.caretRangeFromPoint(event.clientX, event.clientY);
          insertAt(range, variable);
        }}
      />
    </div>
  );
}

/** Subject and body of an automatic reply, with blocks to drag or click into the text. */
export function TemplateEditor({
  id,
  name,
  subject,
  body,
  disabled,
  onChange,
}: {
  id: string;
  /** Which reply this is, read out with each field. */
  name?: string;
  subject: string;
  body: string;
  disabled?: boolean;
  onChange: (key: "subject" | "body", value: string) => void;
}) {
  const insert = useRef<((variable: TemplateVariable) => void) | null>(null);
  const t = useTranslations();
  const variables = useMemo(() => replyVariables(t), [t]);
  return (
    <div className="flex flex-col gap-3">
      {!disabled && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            {t("templates.editor.hint")}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {variables.map((variable) => (
              <button
                key={variable.key}
                type="button"
                draggable
                title={t("templates.editor.example", {
                  example: variable.example.trim(),
                })}
                className={cn(
                  chipClass,
                  "mx-0 cursor-grab gap-0.5 py-1 active:cursor-grabbing",
                )}
                onDragStart={(event) => {
                  event.dataTransfer.setData(MIME, variable.key);
                  event.dataTransfer.setData("text/plain", variable.label);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => insert.current?.(variable)}
              >
                <GripVertical className="size-3 opacity-60" />
                {variable.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <TemplateField
        id={`${id}-subject`}
        name={name}
        label={t("templates.editor.subject")}
        value={subject}
        variables={variables}
        disabled={disabled}
        onChange={(value) => onChange("subject", value)}
        onFocusField={(callback) => (insert.current = callback)}
      />
      <TemplateField
        id={`${id}-body`}
        name={name}
        label={t("templates.editor.body")}
        value={body}
        variables={variables}
        multiline
        disabled={disabled}
        onChange={(value) => onChange("body", value)}
        onFocusField={(callback) => (insert.current = callback)}
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {t("templates.editor.preview")}
        </summary>
        <div className="mt-2 rounded-lg border bg-background p-3">
          <p className="font-medium">{preview(subject, variables)}</p>
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">
            {preview(body, variables)}
          </p>
        </div>
      </details>
    </div>
  );
}
