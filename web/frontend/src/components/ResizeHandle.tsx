import { useRef, useState } from "react";

interface ResizeHandleProps {
  side: "left" | "right";
  onResize: (deltaX: number) => void;
  onReset: () => void;
  ariaLabel: string;
}

export function ResizeHandle({ side, onResize, onReset, ariaLabel }: ResizeHandleProps) {
  const [isDragging, setIsDragging] = useState(false);
  const lastXRef = useRef(0);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    lastXRef.current = e.clientX;
    setIsDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - lastXRef.current;
      lastXRef.current = moveEvent.clientX;
      if (dx !== 0) {
        onResize(side === "left" ? dx : -dx);
      }
    };

    const onUp = () => {
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onResize(side === "left" ? -16 : 16);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          onResize(side === "left" ? 16 : -16);
        }
      }}
      className={`group relative w-1.5 shrink-0 cursor-col-resize select-none transition ${
        isDragging ? "bg-indigo-500/40" : "bg-transparent hover:bg-indigo-500/25"
      }`}
    >
      <div
        className={`mx-auto h-full w-px transition ${
          isDragging ? "bg-indigo-500" : "bg-slate-200 group-hover:bg-indigo-400"
        }`}
      />
    </div>
  );
}
