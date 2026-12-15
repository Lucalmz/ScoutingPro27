import { useEffect, useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import brandIconUrl from '@/assets/brand/icon.svg';
import { StarBorderButton } from '@/components/hero/StarBorderButton';
import { pickLocalized, type PortalLocale, type PortalNavItem, type PortalSectionId } from '@/types/portal';

export interface TopNavProps {
  readonly sections: readonly PortalNavItem[];
  readonly locale: PortalLocale;
  readonly onChangeLocale: (next: PortalLocale) => void;
}

export function TopNav({ sections, locale, onChangeLocale }: TopNavProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeId, setActiveId] = useState<PortalSectionId>('hero');

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 18);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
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
  }, [sections]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const ctaLabel = locale === 'zh' ? '立即部署' : 'Get Started';

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 border-b transition-[background-color,border-color,backdrop-filter] duration-[250ms] ease-out ${
        scrolled
          ? 'bg-[#000101]/90 border-white/[0.14] backdrop-blur-md'
          : 'bg-[#000101]/72 border-white/[0.09] backdrop-blur-sm'
      }`}
    >
      {/* Top 1px subtle highlight edge */}
      <div className="h-px w-full bg-white/[0.06]" aria-hidden="true" />

      <div className="mx-auto w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] lg:w-[calc(100%-3.5rem)] max-w-[1344px] h-16 px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-3">
        {/* Brand Masthead */}
        <a
          href="#hero"
          className="inline-flex items-center gap-2.5 shrink-0 text-[#ecebe7] no-underline group min-h-10"
          onClick={() => setMobileOpen(false)}
        >
          <span className="relative flex h-8 w-8 items-center justify-center rounded-[7px] border border-white/[0.14] bg-[#040608] overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <img src={brandIconUrl} alt="" width={28} height={28} className="h-7 w-7 object-contain" />
          </span>
          <span className="flex flex-col">
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#ecebe7] leading-none">
              ScoutingPro27
            </span>
            <span className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-mono text-[#757168] leading-none">
              <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                <span className="signal-dot-ring absolute inset-0 rounded-full" />
                <span className="signal-dot-core relative h-1.5 w-1.5 rounded-full" />
              </span>
              <span>FTC 27570</span>
            </span>
          </span>
        </a>

        {/* Primary Inline Navigation */}
        <nav aria-label={locale === 'zh' ? '主导航' : 'Primary'} className="hidden md:flex items-center gap-1">
          {sections.map((item) => {
            const isActive = activeId === item.id;
            return (
              <a
                key={item.id}
                href={item.href}
                aria-current={isActive ? 'location' : undefined}
                className={`relative px-3.5 py-2 text-[13.5px] font-medium rounded-md transition-[color,background-color] duration-[220ms] ease-out min-h-9 inline-flex items-center ${
                  isActive
                    ? 'text-[#ecebe7] bg-white/[0.06]'
                    : 'text-[#9e998e] hover:text-[#ecebe7] hover:bg-white/[0.03]'
                }`}
              >
                <span>{pickLocalized(item.label, locale)}</span>
                {isActive ? (
                  <span
                    className="absolute bottom-1 left-3.5 right-3.5 h-px bg-[#00c758]/80"
                    aria-hidden="true"
                  />
                ) : null}
              </a>
            );
          })}
        </nav>

        {/* Right Controls: Live ZH/EN Switch + StarBorder CTA + Mobile Menu */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div
            role="group"
            aria-label={locale === 'zh' ? '语言切换' : 'Language switch'}
            className="inline-flex items-center rounded-full border border-white/[0.12] bg-[#040608] p-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
          >
            <button
              type="button"
              aria-pressed={locale === 'zh'}
              onClick={() => onChangeLocale('zh')}
              className={`min-h-8 min-w-10 px-2.5 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer ${
                locale === 'zh'
                  ? 'bg-[#ecebe7] text-[#000101]'
                  : 'text-[#8e897f] hover:text-[#ecebe7]'
              }`}
            >
              中文
            </button>
            <button
              type="button"
              aria-pressed={locale === 'en'}
              onClick={() => onChangeLocale('en')}
              className={`min-h-8 min-w-10 px-2.5 rounded-full text-[12px] font-medium transition-[color,background-color] duration-[220ms] ease-out cursor-pointer ${
                locale === 'en'
                  ? 'bg-[#ecebe7] text-[#000101]'
                  : 'text-[#8e897f] hover:text-[#ecebe7]'
              }`}
            >
              EN
            </button>
          </div>

          <div className="hidden sm:block">
            <StarBorderButton href="#quickstart" size="sm">
              <span>{ctaLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-[#00c758]" aria-hidden="true" />
            </StarBorderButton>
          </div>

          <button
            type="button"
            className="md:hidden inline-flex items-center justify-center h-10 w-10 rounded-lg border border-white/[0.12] bg-[#040608] text-[#ecebe7] transition-[border-color,background-color] duration-[220ms] ease-out hover:border-white/25 cursor-pointer"
            aria-expanded={mobileOpen}
            aria-controls="mobile-portal-menu"
            aria-label={
              mobileOpen
                ? locale === 'zh'
                  ? '关闭导航菜单'
                  : 'Close navigation menu'
                : locale === 'zh'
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
        className="md:hidden border-t border-white/[0.1] bg-[#020204]/95 backdrop-blur-md transition-[opacity,transform] duration-[250ms] ease-out"
      >
        <nav
          aria-label={locale === 'zh' ? '移动端导航' : 'Mobile'}
          className="mx-auto w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-[1344px] px-4 py-3 flex flex-col gap-1"
        >
          {sections.map((item) => {
            const isActive = activeId === item.id;
            return (
              <a
                key={item.id}
                href={item.href}
                aria-current={isActive ? 'location' : undefined}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-[color,background-color] duration-[220ms] ease-out min-h-11 ${
                  isActive
                    ? 'bg-white/[0.08] text-[#ecebe7]'
                    : 'text-[#9e998e] hover:text-[#ecebe7] hover:bg-white/[0.04]'
                }`}
              >
                <span>{pickLocalized(item.label, locale)}</span>
                <span className="h-1.5 w-1.5 rounded-full bg-[#00c758]" style={{ opacity: isActive ? 1 : 0 }} aria-hidden="true" />
              </a>
            );
          })}
          <div className="pt-2 pb-1 sm:hidden">
            <StarBorderButton
              href="#quickstart"
              size="md"
              className="w-full"
              onClick={() => setMobileOpen(false)}
            >
              <span>{ctaLabel}</span>
              <ArrowUpRight className="h-4 w-4 text-[#00c758]" aria-hidden="true" />
            </StarBorderButton>
          </div>
        </nav>
      </div>
    </header>
  );
}
