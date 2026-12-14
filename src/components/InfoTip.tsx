import React, { useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';

interface InfoTipProps {
  text: string;
  label?: string;
}

/**
 * Minimal, accessible inline info button for fields where a user may not know what to enter.
 */
export const InfoTip: React.FC<InfoTipProps> = ({ text, label = 'More information' }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <span ref={containerRef} className="relative inline-flex items-center align-middle">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="inline-flex items-center justify-center w-5 h-5 rounded-full text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
      >
        <Info className="w-3.5 h-3.5" strokeWidth={2} />
      </button>

      {open && (
        <span
          id={popoverId}
          role="tooltip"
          className="absolute z-40 left-1/2 -translate-x-1/2 bottom-full mb-2 w-60 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#132038] px-3 py-2 text-xs font-normal leading-relaxed text-slate-700 dark:text-slate-200 shadow-lg"
        >
          {text}
        </span>
      )}
    </span>
  );
};
