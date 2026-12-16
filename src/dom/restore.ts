import type { TranslationMode } from '../core/types';
import { normalizeText } from '../core/skeleton';

export const TRANSLATED_ATTR = 'data-poe2kr';
export const TRANSLATED_SELECTOR = `[${TRANSLATED_ATTR}="1"]`;

export interface ChildTextBackup {
  node: Text;
  orig: string;
}

export interface SpanTextBackup {
  el: Element;
  origNodes: Node[];
  origTextNodes: ChildTextBackup[];
}

export interface OriginalSnapshot {
  originalText: string;
  translatedText: string;
  mode: TranslationMode;
  originalChildNodes?: Node[];
  childTextNodes?: ChildTextBackup[];
  spanTextBackups?: SpanTextBackup[];
  hadTitle: boolean;
  prevTitle: string | null;
}

/**
 * Tracks original DOM state in a WeakMap paired with a lightweight live DOM
 * attribute marker (`data-poe2kr="1"`). Detached tooltips/nodes are GC'd
 * automatically while live translated nodes restore losslessly on toggle-off.
 */
export class RestoreStore {
  private readonly snapshots = new WeakMap<Element, OriginalSnapshot>();

  get(el: Element): OriginalSnapshot | undefined {
    return this.snapshots.get(el);
  }

  has(el: Element): boolean {
    return this.snapshots.has(el);
  }

  /**
   * Returns true if `el` currently holds the exact translated text we wrote.
   * Returns false if React reused the DOM node and replaced its text with new
   * English content.
   */
  isCurrentTranslation(el: Element): boolean {
    if (el.getAttribute(TRANSLATED_ATTR) !== '1') {
      return false;
    }
    const snap = this.snapshots.get(el);
    if (!snap) {
      return false;
    }
    const current = normalizeText(el.textContent ?? '');
    return current === snap.translatedText;
  }

  save(el: Element, snapshot: OriginalSnapshot): void {
    this.snapshots.set(el, snapshot);
    el.setAttribute(TRANSLATED_ATTR, '1');
  }

  clearStale(el: Element): OriginalSnapshot | undefined {
    const prev = this.snapshots.get(el);
    this.snapshots.delete(el);
    el.removeAttribute(TRANSLATED_ATTR);
    return prev;
  }

  restoreElement(el: Element): boolean {
    const snap = this.snapshots.get(el);
    el.removeAttribute(TRANSLATED_ATTR);
    if (!snap) {
      return false;
    }
    this.snapshots.delete(el);

    if (snap.spanTextBackups) {
      for (const spanBackup of snap.spanTextBackups) {
        for (const textBackup of spanBackup.origTextNodes) {
          textBackup.node.data = textBackup.orig;
        }
        if (
          spanBackup.origNodes.length > 0 &&
          !childrenMatchOrder(spanBackup.el, spanBackup.origNodes)
        ) {
          spanBackup.el.replaceChildren(...spanBackup.origNodes);
        }
      }
    }

    if (snap.childTextNodes) {
      for (const textBackup of snap.childTextNodes) {
        textBackup.node.data = textBackup.orig;
      }
    }

    if (snap.originalChildNodes && snap.originalChildNodes.length > 0) {
      if (!childrenMatchOrder(el, snap.originalChildNodes)) {
        el.replaceChildren(...snap.originalChildNodes);
      }
    }

    if (snap.hadTitle) {
      if (snap.prevTitle !== null) {
        el.setAttribute('title', snap.prevTitle);
      }
    } else {
      el.removeAttribute('title');
    }

    return true;
  }

  restoreAll(root: ParentNode = document): number {
    const marked = Array.from(root.querySelectorAll(TRANSLATED_SELECTOR));
    let restored = 0;

    // Restore deepest descendants first so nested structures unwind cleanly.
    for (let i = marked.length - 1; i >= 0; i--) {
      const el = marked[i];
      if (el && this.restoreElement(el)) {
        restored++;
      }
    }

    if (root instanceof Element && root.getAttribute(TRANSLATED_ATTR) === '1') {
      if (this.restoreElement(root)) {
        restored++;
      }
    }

    return restored;
  }

  updateTitleHints(
    showOriginalHint: boolean,
    root: ParentNode = document,
  ): void {
    const marked = root.querySelectorAll(TRANSLATED_SELECTOR);
    for (const el of marked) {
      const snap = this.snapshots.get(el);
      if (!snap) continue;
      if (showOriginalHint) {
        if (!snap.hadTitle) {
          el.setAttribute('title', snap.originalText);
        }
      } else if (snap.hadTitle) {
        if (snap.prevTitle !== null) {
          el.setAttribute('title', snap.prevTitle);
        }
      } else {
        el.removeAttribute('title');
      }
    }
  }
}

function childrenMatchOrder(parent: Element, expected: readonly Node[]): boolean {
  const current = parent.childNodes;
  if (current.length !== expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i++) {
    if (current[i] !== expected[i]) {
      return false;
    }
  }
  return true;
}
