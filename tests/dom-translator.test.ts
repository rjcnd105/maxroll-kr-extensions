import { describe, expect, it } from 'vitest';
import {
  IN_PAGE_SELECTOR_RULES,
  readElementTextWithBreaks,
  TOOLTIP_FRAME_SELECTOR,
  TOOLTIP_ROOT_SELECTOR,
  TOOLTIP_SELECTOR_RULES,
} from '../src/dom/dom-translator';
import { isPoe2Route } from '../src/dom/observer';

// Minimal DOM Node stub so behavioral tests run cleanly in Node Vitest without extra frameworks
interface FakeNode {
  nodeType: number;
  data?: string;
  tagName?: string;
  childNodes?: FakeNode[];
}

const NODE_ELEMENT = 1;
const NODE_TEXT = 3;

function textNode(data: string): FakeNode {
  return { nodeType: NODE_TEXT, data };
}

function elem(tagName: string, childNodes: FakeNode[] = []): FakeNode {
  return { nodeType: NODE_ELEMENT, tagName: tagName.toUpperCase(), childNodes };
}

describe('DOM translator & route contracts', () => {
  it('converts <br> elements inside .poe2-lc to newlines instead of gluing words together', () => {
    // Reproduces past bug: Fire Area Spells...<br>Projectiles from... glued into "radiusProjectiles"
    const globalWithNode = globalThis as unknown as { Node?: { TEXT_NODE: number; ELEMENT_NODE: number } };
    const prevNode = globalWithNode.Node;
    globalWithNode.Node = { TEXT_NODE: NODE_TEXT, ELEMENT_NODE: NODE_ELEMENT };
    let extracted = '';
    try {
      const lc = elem('span', [
        elem('span', [textNode('Fire')]),
        textNode(' Area '),
        elem('span', [textNode('Spells')]),
        textNode(' summon a Spirit per 1.5 metres of radius'),
        elem('br'),
        elem('span', [textNode('Projectiles')]),
        textNode(' from '),
        elem('span', [textNode('Fire')]),
        textNode(' '),
        elem('span', [textNode('Spells')]),
        textNode(' summon a Spirit on hit'),
      ]);

      extracted = readElementTextWithBreaks(lc as unknown as Node);
    } finally {
      if (prevNode === undefined) {
        delete globalWithNode.Node;
      } else {
        globalWithNode.Node = prevNode;
      }
    }

    expect(extracted).toBe(
      'Fire Area Spells summon a Spirit per 1.5 metres of radius\nProjectiles from Fire Spells summon a Spirit on hit',
    );
    expect(extracted).not.toContain('radiusProjectiles');
  });

  it('watches the stable #uitools-tooltip-root portal in addition to .uitools-tooltip-frame', () => {
    // Reproduces past bug: .uitools-tooltip-frame mounts inside #uitools-tooltip-root (grandchild of body)
    expect(TOOLTIP_ROOT_SELECTOR).toContain('#uitools-tooltip-root');
    expect(TOOLTIP_ROOT_SELECTOR).toContain(TOOLTIP_FRAME_SELECTOR);
  });

  it('maps critical Maxroll tooltip and skill-panel selectors to the narrowest valid mode', () => {
    const tooltipMap = new Map(TOOLTIP_SELECTOR_RULES.map((r) => [r.selector, r.mode]));
    expect(tooltipMap.get('.poe2-subtitle')).toBe('mod');
    expect(tooltipMap.get('.poe2-variants-header')).toBe('mod');
    expect(tooltipMap.get('.poe2-lockNotice')).toBe('mod');
    expect(tooltipMap.get('.poe2-itemPopup .poe2-utilityMod .poe2-lc')).toBe('mod');
    expect(tooltipMap.get('.poe2-itemPopup .poe2-buildPlannerPanel__levelValue')).toBe('mod');
    expect(tooltipMap.get('.poe2-itemPopup .poe2-buildPlannerPanel__notes')).toBe('mod');
    expect(tooltipMap.get('.poe2-gemPopup .poe2-description')).toBe('description');
    expect(tooltipMap.get('.poe2-passivePopup .poe2-passiveName')).toBe('name');

    const inPageMap = new Map(IN_PAGE_SELECTOR_RULES.map((r) => [r.selector, r.mode]));
    expect(inPageMap.get('[class*="inline-layout_TooltipInline__"] > span:last-child')).toBe('name');
    expect(inPageMap.get('[class*="skills-v2_gem__"] > span:last-child')).toBe('name');
    expect(inPageMap.get('[class*="skills-v2_gem__"]')).toBe('name');
    expect(inPageMap.get('[class*="skills-v2_itemType"]')).toBe('mod');
    expect(inPageMap.get('.poe2-active-skill')).toBe('name');
    expect(inPageMap.get('.poe2-passive-skill')).toBe('name');
    expect(inPageMap.get('.poe2-base-item')).toBe('name');
    expect(inPageMap.get('.poe2-unique-item')).toBe('name');
    expect(inPageMap.get('.poe2-tag')).toBe('name');
    expect(inPageMap.get('.poe2-keyword')).toBe('name');
    expect(inPageMap.get('[class*="leveling-path_Step__name__"]')).toBe('name');
  });

  it('strictly restricts active route gating to /poe2 and /poe2/*', () => {
    expect(isPoe2Route('/poe2')).toBe(true);
    expect(isPoe2Route('/poe2/')).toBe(true);
    expect(isPoe2Route('/poe2/planner/pufby0g9')).toBe(true);
    expect(isPoe2Route('/poe2/farming-strategy-planner')).toBe(true);

    expect(isPoe2Route('/')).toBe(false);
    expect(isPoe2Route('/d4')).toBe(false);
    expect(isPoe2Route('/poe')).toBe(false);
    expect(isPoe2Route('/poe2026')).toBe(false);
  });
});
