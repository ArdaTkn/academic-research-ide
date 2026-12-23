export interface CaretCoords {
  top: number;
  left: number;
  lineHeight: number;
}

const MIRROR_PROPERTIES = [
  "boxSizing",
  "width",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "textTransform",
  "wordSpacing",
  "lineHeight",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "tabSize",
] as const;

/**
 * Measure approximate caret coordinates relative to the textarea's top-left corner
 * using an off-screen mirror element. Falls back safely in headless/jsdom environments.
 */
export function getTextareaCaretCoords(
  textarea: HTMLTextAreaElement,
  position: number,
): CaretCoords {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { top: 24, left: 16, lineHeight: 20 };
  }
  if (textarea.clientWidth <= 0) {
    return { top: 24, left: 16, lineHeight: 20 };
  }

  const computed = window.getComputedStyle(textarea);
  const parsedLineHeight = Number.parseFloat(computed.lineHeight);
  const parsedFontSize = Number.parseFloat(computed.fontSize) || 14;
  const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : parsedFontSize * 1.5;

  const mirror = document.createElement("div");
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.wordWrap = "break-word";
  mirror.style.overflow = "hidden";
  mirror.style.top = "-9999px";
  mirror.style.left = "-9999px";

  for (const prop of MIRROR_PROPERTIES) {
    mirror.style[prop] = computed[prop];
  }

  const clampedPos = Math.max(0, Math.min(position, textarea.value.length));
  mirror.textContent = textarea.value.slice(0, clampedPos);

  const marker = document.createElement("span");
  marker.textContent = textarea.value.slice(clampedPos, clampedPos + 1) || ".";
  mirror.appendChild(marker);

  document.body.appendChild(mirror);
  try {
    const rawTop = marker.offsetTop - textarea.scrollTop + lineHeight + 4;
    const rawLeft = marker.offsetLeft - textarea.scrollLeft;
    const maxLeft = Math.max(8, textarea.clientWidth - 320);
    const maxTop = Math.max(24, textarea.clientHeight - 24);
    return {
      top: Math.max(16, Math.min(rawTop, maxTop)),
      left: Math.max(8, Math.min(rawLeft, maxLeft)),
      lineHeight,
    };
  } finally {
    document.body.removeChild(mirror);
  }
}
