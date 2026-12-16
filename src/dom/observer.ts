import type { ExtensionSettings, TranslatorLifecycle } from '../core/types';
import {
  DomTranslator,
  IN_PAGE_CANDIDATE_SELECTOR,
  TOOLTIP_FRAME_SELECTOR,
  TOOLTIP_ROOT_SELECTOR,
} from './dom-translator';

export function isPoe2Route(pathname: string): boolean {
  return pathname === '/poe2' || pathname.startsWith('/poe2/');
}

interface NavigationLike extends EventTarget {
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

function getNavigationApi(): NavigationLike | null {
  const nav = (globalThis as unknown as { navigation?: NavigationLike })
    .navigation;
  if (nav && typeof nav.addEventListener === 'function') {
    return nav;
  }
  return null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (target as HTMLElement).isContentEditable === true;
}

export interface ObserverCallbacks {
  onToggleEnabled(nextEnabled: boolean): Promise<void>;
}

/**
 * Explicit lifecycle state machine (`dormant` | `observing` | `paused`) that
 * keeps non-`/poe2` Maxroll pages at zero observer and zero dictionary cost.
 */
export class MaxrollPoe2Observer {
  private readonly domTranslator: DomTranslator;
  private readonly callbacks: ObserverCallbacks;

  private lifecycle: TranslatorLifecycle = 'dormant';
  private settings: ExtensionSettings;
  private lastPathname: string;
  private started = false;

  private bodyTooltipWatcher: MutationObserver | null = null;
  private tooltipObserver: MutationObserver | null = null;
  private watchedTooltipEl: Element | null = null;
  private tooltipFlushQueued = false;

  private intersectionObserver: IntersectionObserver | null = null;
  private pageObserver: MutationObserver | null = null;
  private pendingIntersecting = new Set<Element>();
  private intersectFlushScheduled = false;

  private pendingAddedRoots = new Set<Element>();
  private addedFlushTimer: number | null = null;

  private routeCheckScheduled = false;

  constructor(
    domTranslator: DomTranslator,
    initialSettings: ExtensionSettings,
    callbacks: ObserverCallbacks,
  ) {
    this.domTranslator = domTranslator;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    this.lastPathname = window.location.pathname;
  }

  getLifecycle(): TranslatorLifecycle {
    return this.lifecycle;
  }

  getSettings(): ExtensionSettings {
    return { ...this.settings };
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    this.attachRouteListeners();
    window.addEventListener('keydown', this.handleKeyDown, true);

    this.reconcileLifecycle();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;

    this.detachRouteListeners();
    window.removeEventListener('keydown', this.handleKeyDown, true);
    this.teardownObservers(true);
    this.lifecycle = 'dormant';
  }

  applySettings(next: ExtensionSettings): void {
    const prevHint = this.settings.showOriginalHint;
    this.settings = { ...next };

    if (prevHint !== next.showOriginalHint) {
      this.domTranslator.setShowOriginalHint(next.showOriginalHint);
    }

    this.reconcileLifecycle();
  }

  /**
   * Restores and re-translates current live PoE2 elements (used after dictionary
   * hot-reload or reset).
   */
  refreshTranslations(): void {
    if (this.lifecycle !== 'observing') return;
    this.teardownObservers(true);
    this.enterObserving();
  }

  private reconcileLifecycle(): void {
    const onPoe2 = isPoe2Route(window.location.pathname);

    if (!onPoe2) {
      if (this.lifecycle !== 'dormant') {
        this.teardownObservers(true);
        this.lifecycle = 'dormant';
      }
      return;
    }

    if (!this.settings.enabled) {
      if (this.lifecycle === 'observing') {
        this.teardownObservers(true);
      }
      this.lifecycle = 'paused';
      return;
    }

    if (this.lifecycle !== 'observing') {
      this.enterObserving();
    }
  }

  private enterObserving(): void {
    this.lifecycle = 'observing';

    this.intersectionObserver = new IntersectionObserver(
      this.handleIntersections,
      { rootMargin: '200px' },
    );

    // 1. Watch `#uitools-tooltip-root` (stable portal container) or `.uitools-tooltip-frame`
    const existingTooltip =
      document.getElementById('uitools-tooltip-root') ??
      document.querySelector(TOOLTIP_FRAME_SELECTOR);
    if (existingTooltip) {
      this.attachTooltipObserver(existingTooltip);
      this.scheduleTooltipTranslation();
    }

    if (document.body) {
      this.bodyTooltipWatcher = new MutationObserver(this.handleBodyChildren);
      this.bodyTooltipWatcher.observe(document.body, {
        childList: true,
        subtree: false,
      });
    }

    // 2. Register existing in-page PoE2 candidates lazily (viewport + 200px only)
    this.registerCandidatesInSubtree(document);

    // 3. Observe newly mounted SPA subtrees without rescanning the full document
    const pageRoot = document.querySelector('main') ?? document.body;
    if (pageRoot) {
      this.pageObserver = new MutationObserver(this.handlePageMutations);
      this.pageObserver.observe(pageRoot, {
        childList: true,
        subtree: true,
      });
    }
  }

  private teardownObservers(restoreDom: boolean): void {
    this.domTranslator.cancelPendingBatches();

    if (this.bodyTooltipWatcher) {
      this.bodyTooltipWatcher.disconnect();
      this.bodyTooltipWatcher = null;
    }
    if (this.tooltipObserver) {
      this.tooltipObserver.disconnect();
      this.tooltipObserver = null;
    }
    this.watchedTooltipEl = null;
    this.tooltipFlushQueued = false;

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }
    if (this.pageObserver) {
      this.pageObserver.disconnect();
      this.pageObserver = null;
    }

    this.pendingIntersecting.clear();
    this.intersectFlushScheduled = false;
    this.pendingAddedRoots.clear();

    if (this.addedFlushTimer !== null) {
      window.clearTimeout(this.addedFlushTimer);
      this.addedFlushTimer = null;
    }

    if (restoreDom) {
      this.domTranslator.restoreAll();
    }
  }

  private attachTooltipObserver(tooltipEl: Element): void {
    if (this.watchedTooltipEl === tooltipEl && this.tooltipObserver) {
      return;
    }
    if (this.tooltipObserver) {
      this.tooltipObserver.disconnect();
    }
    this.watchedTooltipEl = tooltipEl;
    this.tooltipObserver = new MutationObserver(this.handleTooltipMutations);
    this.tooltipObserver.observe(tooltipEl, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  private readonly handleBodyChildren = (mutations: MutationRecord[]): void => {
    if (this.lifecycle !== 'observing' || this.domTranslator.isMutating) {
      return;
    }

    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;
        const tooltip = el.matches(TOOLTIP_ROOT_SELECTOR)
          ? el
          : el.querySelector(TOOLTIP_ROOT_SELECTOR);
        if (tooltip) {
          this.attachTooltipObserver(tooltip);
          this.scheduleTooltipTranslation();
        }
      }

      if (this.watchedTooltipEl && !this.watchedTooltipEl.isConnected) {
        if (this.tooltipObserver) {
          this.tooltipObserver.disconnect();
          this.tooltipObserver = null;
        }
        this.watchedTooltipEl = null;
      }
    }
  };

  private readonly handleTooltipMutations = (): void => {
    if (this.lifecycle !== 'observing' || this.domTranslator.isMutating) {
      return;
    }
    this.scheduleTooltipTranslation();
  };

  private scheduleTooltipTranslation(): void {
    if (this.tooltipFlushQueued || !this.watchedTooltipEl) {
      return;
    }
    this.tooltipFlushQueued = true;
    queueMicrotask(() => {
      this.tooltipFlushQueued = false;
      if (
        this.lifecycle !== 'observing' ||
        !this.watchedTooltipEl ||
        !this.watchedTooltipEl.isConnected
      ) {
        return;
      }
      const frames = this.watchedTooltipEl.matches(TOOLTIP_FRAME_SELECTOR)
        ? [this.watchedTooltipEl]
        : Array.from(
            this.watchedTooltipEl.querySelectorAll(TOOLTIP_FRAME_SELECTOR),
          );
      for (const frame of frames) {
        void this.domTranslator.translateTooltipRoot(frame);
      }
    });
  }

  private readonly handlePageMutations = (mutations: MutationRecord[]): void => {
    if (this.lifecycle !== 'observing' || this.domTranslator.isMutating) {
      return;
    }

    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as Element;

        // Tooltip mounted inside a portal container under <main>/<body>
        if (el.matches(TOOLTIP_FRAME_SELECTOR)) {
          this.attachTooltipObserver(el);
          this.scheduleTooltipTranslation();
          continue;
        }
        if (el.closest(TOOLTIP_FRAME_SELECTOR) !== null) {
          continue;
        }

        const nestedTooltip = el.querySelector(TOOLTIP_FRAME_SELECTOR);
        if (nestedTooltip) {
          this.attachTooltipObserver(nestedTooltip);
          this.scheduleTooltipTranslation();
        }

        this.pendingAddedRoots.add(el);
      }
    }

    if (this.pendingAddedRoots.size > 0 && this.addedFlushTimer === null) {
      this.addedFlushTimer = window.setTimeout(() => {
        this.addedFlushTimer = null;
        if (this.lifecycle !== 'observing') {
          this.pendingAddedRoots.clear();
          return;
        }
        const roots = Array.from(this.pendingAddedRoots);
        this.pendingAddedRoots.clear();
        for (const root of roots) {
          if (!root.isConnected) continue;
          this.registerCandidatesInSubtree(root);
        }
      }, 40);
    }
  };

  private registerCandidatesInSubtree(root: ParentNode): void {
    const io = this.intersectionObserver;
    if (!io) return;

    if (
      root instanceof Element &&
      root.closest(TOOLTIP_FRAME_SELECTOR) === null &&
      root.matches(IN_PAGE_CANDIDATE_SELECTOR)
    ) {
      io.observe(root);
    }

    const matches = root.querySelectorAll(IN_PAGE_CANDIDATE_SELECTOR);
    for (const el of matches) {
      if (el.closest(TOOLTIP_FRAME_SELECTOR) !== null) continue;
      io.observe(el);
    }
  }

  private readonly handleIntersections = (
    entries: IntersectionObserverEntry[],
  ): void => {
    if (this.lifecycle !== 'observing') return;

    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      this.intersectionObserver?.unobserve(entry.target);
      this.pendingIntersecting.add(entry.target);
    }

    if (this.pendingIntersecting.size > 0 && !this.intersectFlushScheduled) {
      this.intersectFlushScheduled = true;
      queueMicrotask(() => {
        this.intersectFlushScheduled = false;
        if (this.lifecycle !== 'observing') {
          this.pendingIntersecting.clear();
          return;
        }
        const batch = Array.from(this.pendingIntersecting);
        this.pendingIntersecting.clear();
        void this.domTranslator.translateElementsBatched(batch);
      });
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!isPoe2Route(window.location.pathname)) return;
    if (
      !event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.code !== 'KeyK'
    ) {
      return;
    }
    if (isEditableTarget(event.target)) return;

    event.preventDefault();
    const nextEnabled = !this.settings.enabled;
    this.settings = { ...this.settings, enabled: nextEnabled };
    this.reconcileLifecycle();
    void this.callbacks.onToggleEnabled(nextEnabled);
  };

  private attachRouteListeners(): void {
    window.addEventListener('popstate', this.handlePossibleRouteChange);
    window.addEventListener('hashchange', this.handlePossibleRouteChange);
    document.addEventListener('click', this.handleDocumentClick, {
      capture: true,
      passive: true,
    });

    const nav = getNavigationApi();
    if (nav) {
      nav.addEventListener('currententrychange', this.handlePossibleRouteChange);
    }
  }

  private detachRouteListeners(): void {
    window.removeEventListener('popstate', this.handlePossibleRouteChange);
    window.removeEventListener('hashchange', this.handlePossibleRouteChange);
    document.removeEventListener('click', this.handleDocumentClick, true);

    const nav = getNavigationApi();
    if (nav) {
      nav.removeEventListener(
        'currententrychange',
        this.handlePossibleRouteChange,
      );
    }
  }

  private readonly handleDocumentClick = (): void => {
    if (this.routeCheckScheduled) return;
    this.routeCheckScheduled = true;
    requestAnimationFrame(() => {
      this.routeCheckScheduled = false;
      this.handlePossibleRouteChange();
    });
  };

  private readonly handlePossibleRouteChange = (): void => {
    const nextPathname = window.location.pathname;
    if (nextPathname === this.lastPathname) {
      return;
    }

    const wasObserving = this.lifecycle === 'observing';
    this.lastPathname = nextPathname;
    this.reconcileLifecycle();

    // Navigating between two `/poe2/*` pages: re-attach pageObserver if `<main>` was replaced
    if (wasObserving && this.lifecycle === 'observing') {
      this.teardownObservers(false);
      this.enterObserving();
    }
  };
}
