import { useEffect, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';

interface StarBorderBaseProps {
  readonly children: ReactNode;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

type StarBorderAnchorProps = StarBorderBaseProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & {
    readonly href: string;
  };

type StarBorderNativeButtonProps = StarBorderBaseProps &
  ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly href?: undefined;
  };

export type StarBorderButtonProps = StarBorderAnchorProps | StarBorderNativeButtonProps;

function buildPillPath(width: number, height: number): string {
  const w = Math.max(40, Math.round(width));
  const h = Math.max(28, Math.round(height));
  const r = Math.max(1, Math.floor((h - 2) / 2));
  const rightX = Math.max(r + 1, w - r - 1);
  return `M ${r + 1} 1 H ${rightX} A ${r} ${r} 0 0 1 ${w - 1} ${1 + r} A ${r} ${r} 0 0 1 ${rightX} ${h - 1} H ${r + 1} A ${r} ${r} 0 0 1 1 ${1 + r} A ${r} ${r} 0 0 1 ${r + 1} 1 Z`;
}

/**
 * Pure CSS offset-path orbiting specular pill CTA button (>= 200ms floor).
 */
export function StarBorderButton(props: StarBorderButtonProps) {
  const { children, size = 'md', className = '', ...rest } = props;
  const anchorRef = useRef<HTMLAnchorElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isAnchor = typeof props.href === 'string';

  useEffect(() => {
    const el: HTMLElement | null = isAnchor ? anchorRef.current : buttonRef.current;
    if (!el) return;

    const updatePath = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        el.style.setProperty('--star-border-path', `path("${buildPillPath(rect.width, rect.height)}")`);
      }
    };

    updatePath();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updatePath);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children, size, isAnchor]);

  const innerSizeClasses =
    size === 'sm'
      ? 'px-4 py-2 text-[13px] font-medium min-h-9'
      : 'px-6 py-3 text-sm font-medium min-h-11';

  const orbStyle: CSSProperties =
    size === 'sm'
      ? { width: '74px', height: '28px' }
      : { width: '104px', height: '36px' };

  if (isAnchor) {
    const { href, ...anchorRest } = rest as AnchorHTMLAttributes<HTMLAnchorElement>;
    return (
      <a ref={anchorRef} href={href} className={`star-border-btn ${className}`} {...anchorRest}>
        <span className="star-border-orb" style={orbStyle} aria-hidden="true" />
        <span className={`star-border-inner-mask ${innerSizeClasses}`}>{children}</span>
      </a>
    );
  }

  const { type = 'button', ...buttonRest } = rest as ButtonHTMLAttributes<HTMLButtonElement>;
  return (
    <button ref={buttonRef} type={type} className={`star-border-btn ${className}`} {...buttonRest}>
      <span className="star-border-orb" style={orbStyle} aria-hidden="true" />
      <span className={`star-border-inner-mask ${innerSizeClasses}`}>{children}</span>
    </button>
  );
}
