import { useEffect, useState } from 'react';
import { ArrowUpRight, Menu, Moon, Sun, X } from 'lucide-react';
import brandIconUrl from '@/assets/brand/icon.svg';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import {
  pickLocalized,
  usePortalNavigation,
  usePortalTheme,
  type PortalLocale,
  type PortalNavItem,
  type PortalSectionId,
} from '@/types/portal';

export interface TopNavProps {
  readonly sections: readonly PortalNavItem[];
  readonly locale: PortalLocale;
  readonly onChangeLocale: (next: PortalLocale) => void;
}

export function TopNav({ sections, locale, onChangeLocale }: TopNavProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeId, setActiveId] = useState<PortalSectionId>('hero');

  const { theme, toggleTheme } = usePortalTheme();
  const { view, openDemo, openDocs, openHome } = usePortalNavigation();

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 18);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (view !== 'home' || typeof IntersectionObserver === 'undefined') return;
    const sectionIds: PortalSectionId[] = ['hero', ...sections.map((s) => s.id)];
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);

    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id as PortalSectionId);
          }
        }
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: 0.01 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [sections, view]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const isZh = locale === 'zh';
  const ctaLabel = isZh ? '开启引导 Demo' : 'Guided Demo';
  const themeToggleLabel =
    theme === 'dark'
      ? isZh
        ? '切换至浅色主题'
        : 'Switch to light theme'
      : isZh
        ? '切换至深色主题'
        : 'Switch to dark theme';

  const handleSectionSelect = (sectionId: PortalSectionId) => {
    setMobileOpen(false);
    openHome(sectionId);
  };

  return (
    <header
      style={{ backgroundColor: scrolled ? 'var(--nav-bg-scrolled)' : 'var(--nav-bg)' }}
      className="fixed top-0 inset-x-0 z-50 border-b border-[var(--sp-border)] backdrop-blur-md transition-[background-color,border-color,backdrop-filter] duration-[250ms] ease-out"
    >
      {/* Top 1px subtle highlight edge */}
      <div className="h-px w-full bg-[var(--sp-border-subtle)]" aria-hidden="true" />

      <div className="mx-auto w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] lg:w-[calc(100%-3.5rem)] max-w-[1344px] h-16 px-3 sm:px-6 lg:px-10 flex items-center justify-between gap-2 sm:gap-3">
        {/* Brand Masthead */}
        <a
          href="#hero"
          className="inline-flex items-center gap-2 sm:gap-2.5 shrink-0 text-[var(--foreground)] no-underline group min-h-10"
          onClick={(e) => {
            e.preventDefault();
            handleSectionSelect('hero');
          }}
        >
          <span className="relative flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--sp-border-strong)] bg-[var(--secondary)] overflow-hidden shadow-[inset_0_1px_0_var(--specular-highlight)]">
            <img src={brandIconUrl} alt="" width={28} height={28} className="h-7 w-7 object-contain" />
          </span>
          <span className="flex flex-col">
            <span className="text-[14px] sm:text-[15px] font-semibold tracking-[-0.02em] text-[var(--foreground)] leading-none">
              ScoutingPro27
            </span>
            <span className="mt-1 inline-flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono text-[var(--signal-live-ink)] leading-none">
              <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                <span className="signal-dot-ring absolute inset-0 rounded-full" />
                <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
              </span>
              <span>FTC 27570</span>
            </span>
          </span>
        </a>

        {/* Primary Inline View Switcher & Section Navigation */}
        <div className="hidden md:flex items-center gap-2 min-w-0">
          <div
            role="group"
            aria-label={isZh ? '视图模式切换' : 'View switcher'}
            className="inline-flex items-center rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] p-0.5 shadow-[inset_0_1px_0_var(--specular-highlight)] shrink-0"
          >
            <button
              type="button"
              aria-pressed={view === 'home'}
              onClick={() => openHome('hero')}
              className={`min-h-8 px-3 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer whitespace-nowrap ${
                view === 'home'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {isZh ? '介绍页' : 'Home'}
            </button>
            <button
              type="button"
              aria-pressed={view === 'docs'}
              onClick={() => openDocs()}
              className={`min-h-8 px-3 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer whitespace-nowrap ${
                view === 'docs'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {isZh ? '使用教程' : 'Tutorials'}
            </button>
            <button
              type="button"
              aria-pressed={view === 'demo'}
              onClick={() => openDemo('scout', false)}
              className={`min-h-8 px-3 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer whitespace-nowrap ${
                view === 'demo'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              {isZh ? '在线单机体验' : 'Live Demo'}
            </button>
          </div>

          {view === 'home' ? (
            <nav aria-label={isZh ? '主导航' : 'Primary'} className="hidden lg:flex items-center gap-0.5">
              {sections.map((item) => {
                const isActive = activeId === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    aria-current={isActive ? 'location' : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      handleSectionSelect(item.id);
                    }}
                    className={`relative px-2.5 xl:px-3 py-2 text-[13px] font-medium rounded-md transition-[color,background-color] duration-[220ms] ease-out min-h-9 inline-flex items-center whitespace-nowrap ${
                      isActive
                        ? 'text-[var(--signal-live-ink)] bg-[var(--signal-live-bg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--sp-tint)]'
                    }`}
                  >
                    <span>{pickLocalized(item.label, locale)}</span>
                    {isActive ? (
                      <span
                        className="absolute bottom-1 left-2.5 right-2.5 h-px bg-[var(--signal-live)]"
                        aria-hidden="true"
                      />
                    ) : null}
                  </a>
                );
              })}
            </nav>
          ) : null}
        </div>

        {/* Right Controls: Theme Toggle + ZH/EN + Guided Demo CTA + Mobile Menu */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-pressed={theme === 'light'}
            aria-label={themeToggleLabel}
            title={themeToggleLabel}
            className="inline-flex items-center justify-center h-9 w-9 rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)] hover:border-[var(--sp-border-strong)] hover:bg-[var(--sp-tint-hover)] transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <div
            role="group"
            aria-label={isZh ? '语言切换' : 'Language switch'}
            className="inline-flex items-center rounded-full border border-[var(--sp-border)] bg-[var(--secondary)] p-0.5 shadow-[inset_0_1px_0_var(--specular-highlight)]"
          >
            <button
              type="button"
              aria-pressed={locale === 'zh'}
              onClick={() => onChangeLocale('zh')}
              className={`min-h-8 min-w-9 sm:min-w-10 px-2 sm:px-2.5 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer ${
                locale === 'zh'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              中文
            </button>
            <button
              type="button"
              aria-pressed={locale === 'en'}
              onClick={() => onChangeLocale('en')}
              className={`min-h-8 min-w-9 sm:min-w-10 px-2 sm:px-2.5 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer ${
                locale === 'en'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--foreground)]'
              }`}
            >
              EN
            </button>
          </div>

          <div className="hidden sm:block">
            <StarBorderButton
              size="sm"
              onClick={() => {
                setMobileOpen(false);
                openDemo('scout', true);
              }}
            >
              <span>{ctaLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[var(--signal-live-ink)]" aria-hidden="true" />
            </StarBorderButton>
          </div>

          <button
            type="button"
            className="md:hidden inline-flex items-center justify-center h-9 w-9 rounded-lg border border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)] transition-[border-color,background-color] duration-[220ms] ease-out hover:border-[var(--sp-border-strong)] cursor-pointer"
            aria-expanded={mobileOpen}
            aria-controls="mobile-portal-menu"
            aria-label={
              mobileOpen
                ? isZh
                  ? '关闭导航菜单'
                  : 'Close navigation menu'
                : isZh
                  ? '打开导航菜单'
                  : 'Open navigation menu'
            }
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Collapsible Mobile Drawer */}
      <div
        id="mobile-portal-menu"
        hidden={!mobileOpen}
        style={{ backgroundColor: 'var(--card)' }}
        className="md:hidden border-t border-[var(--sp-border)] backdrop-blur-md transition-[opacity,transform] duration-[250ms] ease-out"
      >
        <nav
          aria-label={isZh ? '移动端导航' : 'Mobile'}
          className="mx-auto w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-[1344px] px-4 py-3 flex flex-col gap-2"
        >
          <div className="grid grid-cols-3 gap-2 pb-1">
            <button
              type="button"
              aria-pressed={view === 'home'}
              onClick={() => {
                setMobileOpen(false);
                openHome('hero');
              }}
              className={`min-h-10 rounded-lg border text-xs font-medium transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer ${
                view === 'home'
                  ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)]'
              }`}
            >
              {isZh ? '介绍页' : 'Home'}
            </button>
            <button
              type="button"
              aria-pressed={view === 'docs'}
              onClick={() => {
                setMobileOpen(false);
                openDocs();
              }}
              className={`min-h-10 rounded-lg border text-xs font-medium transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer ${
                view === 'docs'
                  ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)]'
              }`}
            >
              {isZh ? '使用教程' : 'Tutorials'}
            </button>
            <button
              type="button"
              aria-pressed={view === 'demo'}
              onClick={() => {
                setMobileOpen(false);
                openDemo('scout', false);
              }}
              className={`min-h-10 rounded-lg border text-xs font-medium transition-[color,background-color,border-color] duration-[220ms] ease-out cursor-pointer ${
                view === 'demo'
                  ? 'border-[var(--sp-border-strong)] bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'border-[var(--sp-border)] bg-[var(--secondary)] text-[var(--foreground)]'
              }`}
            >
              {isZh ? '单机体验' : 'Demo'}
            </button>
          </div>

          {sections.map((item) => {
            const isActive = view === 'home' && activeId === item.id;
            return (
              <a
                key={item.id}
                href={item.href}
                aria-current={isActive ? 'location' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  handleSectionSelect(item.id);
                }}
                className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-[color,background-color] duration-[220ms] ease-out min-h-11 ${
                  isActive
                    ? 'bg-[var(--sp-tint-hover)] text-[var(--foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--sp-tint)]'
                }`}
              >
                <span>{pickLocalized(item.label, locale)}</span>
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--signal-live)]"
                  style={{ opacity: isActive ? 1 : 0 }}
                  aria-hidden="true"
                />
              </a>
            );
          })}
          <div className="pt-2 pb-1 sm:hidden">
            <StarBorderButton
              size="md"
              className="w-full"
              onClick={() => {
                setMobileOpen(false);
                openDemo('scout', true);
              }}
            >
              <span>{ctaLabel}</span>
              <ArrowUpRight className="h-4 w-4 text-[var(--signal-live-ink)]" aria-hidden="true" />
            </StarBorderButton>
          </div>
        </nav>
      </div>
    </header>
  );
}
