import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { LocalizedText, PortalLocale } from '@/types/portal';

export interface CopyCommandButtonProps {
  readonly value: string;
  readonly locale: PortalLocale;
  readonly label?: LocalizedText;
  readonly compact?: boolean;
  readonly className?: string;
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let success = false;
  try {
    success = document.execCommand('copy');
  } catch {
    success = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return success;
}

/**
 * Clipboard copy button with 240ms visual confirmation and non-HTTPS fallback.
 */
export function CopyCommandButton({
  value,
  locale,
  label,
  compact = false,
  className = '',
}: CopyCommandButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const isZh = locale === 'zh';

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    let ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      } else {
        ok = fallbackCopyText(value);
      }
    } catch {
      ok = fallbackCopyText(value);
    }

    if (!ok) return;

    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2200);
  }, [value]);

  const idleText = label ? (isZh ? label.zh : label.en) : isZh ? '复制' : 'Copy';
  const copiedText = isZh ? '已复制' : 'Copied';
  const liveAnnouncement = copied ? (isZh ? '命令已复制到剪贴板' : 'Command copied') : '';

  return (
    <span className="inline-flex items-center shrink-0">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={
          copied
            ? `${copiedText}: ${value}`
            : `${idleText}: ${value}`
        }
        className={`guide-copy-btn inline-flex items-center justify-center gap-1.5 shrink-0 rounded-md border font-mono text-[11px] cursor-pointer ${
          compact ? 'min-h-8 px-2.5 py-1' : 'min-h-10 px-3 py-1.5'
        } ${
          copied
            ? 'border-[#00c758]/55 bg-[#00c758]/10 text-[#ecebe7]'
            : 'border-white/[0.12] bg-[#040608] text-[#b5b0a6] hover:text-[#ecebe7] hover:border-white/25'
        } ${className}`}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5 text-[#757168]" aria-hidden="true" />
        )}
        <span>{copied ? copiedText : idleText}</span>
      </button>
      <span className="visually-hidden" aria-live="polite">
        {liveAnnouncement}
      </span>
    </span>
  );
}
