import { useEffect, useRef } from 'react';

interface SpatialNavigationOptions {
  enabled?: boolean;
  onBack?: () => void;
  onReachTopBoundary?: (info: { currentElement: HTMLElement | null; centerX: number }) => void;
  scopeSelector?: string;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

function isHiddenByAncestors(el: HTMLElement): boolean {
  return Boolean(el.closest('[data-tv-hidden="true"], [aria-hidden="true"], [inert]'));
}

function isElementDisabledOrHidden(el: HTMLElement): boolean {
  return (
    el.hasAttribute('disabled') ||
    el.getAttribute('aria-disabled') === 'true' ||
    el.tabIndex === -1
  );
}

function getRect(el: HTMLElement, rectCache?: Map<HTMLElement, DOMRect>): DOMRect {
  const cached = rectCache?.get(el);
  if (cached) return cached;
  const r = el.getBoundingClientRect();
  rectCache?.set(el, r);
  return r;
}

function isVisibleFocusable(el: HTMLElement, rectCache?: Map<HTMLElement, DOMRect>): boolean {
  if (isElementDisabledOrHidden(el)) return false;
  if (isHiddenByAncestors(el)) return false;
  const rect = getRect(el, rectCache);
  return rect.width > 0 && rect.height > 0;
}

function isLayoutVisible(el: HTMLElement): boolean {
  if (el.offsetParent !== null) return true;
  // Elements with position: fixed (e.g. NavaTopBar) always have offsetParent === null
  return el.getClientRects().length > 0;
}

function getFocusableElements(
  scopeSelector?: string,
  rectCache?: Map<HTMLElement, DOMRect>
): HTMLElement[] {
  const root: ParentNode = scopeSelector
    ? document.querySelector(scopeSelector) || document
    : document;

  const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-tv-focusable="true"]'));
  return nodes.filter((el) => {
    if (isElementDisabledOrHidden(el)) return false;
    if (!isLayoutVisible(el) || isHiddenByAncestors(el)) return false;
    const rect = getRect(el, rectCache);
    return rect.width > 0 && rect.height > 0;
  });
}

function getRowItemsFast(rowEl: HTMLElement): HTMLElement[] {
  const nodes = rowEl.querySelectorAll<HTMLElement>('[data-tv-focusable="true"]');
  const items: HTMLElement[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    if (!isElementDisabledOrHidden(el) && !isHiddenByAncestors(el)) {
      items.push(el);
    }
  }
  return items;
}

function pickClosestHorizontally(
  candidates: HTMLElement[],
  targetX: number,
  rectCache?: Map<HTMLElement, DOMRect>
): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    const rect = getRect(el, rectCache);
    if (rect.width <= 0 || rect.height <= 0) continue;
    const cx = rect.left + rect.width / 2;
    const dist = Math.abs(cx - targetX);
    if (dist < bestDist) {
      bestDist = dist;
      best = el;
    }
  }
  return best;
}

function findNextInGrid(
  current: HTMLElement,
  direction: 'up' | 'down' | 'left' | 'right',
  rowCandidates: HTMLElement[],
  rectCache?: Map<HTMLElement, DOMRect>,
  preferredX?: number | null
): HTMLElement | null {
  const currRect = getRect(current, rectCache);
  const currCx = currRect.left + currRect.width / 2;
  const currCy = currRect.top + currRect.height / 2;

  if (direction === 'left' || direction === 'right') {
    let best: HTMLElement | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < rowCandidates.length; i++) {
      const el = rowCandidates[i];
      if (el === current) continue;
      const r = getRect(el, rectCache);
      if (r.width <= 0 || r.height <= 0) continue;

      const overlapY = Math.min(currRect.bottom, r.bottom) - Math.max(currRect.top, r.top);
      const minH = Math.min(currRect.height, r.height);
      const cy = r.top + r.height / 2;
      const sameHorizontalBand =
        overlapY > minH * 0.3 || Math.abs(cy - currCy) < Math.max(12, minH * 0.5);
      if (!sameHorizontalBand) continue;

      const cx = r.left + r.width / 2;
      if (direction === 'right' ? cx <= currCx + 6 : cx >= currCx - 6) continue;
      const dist = Math.abs(cx - currCx);
      if (dist < bestDist) {
        bestDist = dist;
        best = el;
      }
    }
    return best;
  }

  // Navegación vertical en cuadrícula: primero encontrar la banda/fila adyacente más cercana
  // para nunca saltarse una fila intermedia, y luego elegir la columna más cercana a preferredX/currCx.
  const minVerticalDelta = Math.max(10, currRect.height * 0.35);
  const directional: Array<{ el: HTMLElement; rect: DOMRect; cx: number; cy: number; absDy: number }> = [];
  let nearestAbsDy = Number.POSITIVE_INFINITY;
  let nearestRect: DOMRect | null = null;
  let nearestCy = currCy;

  for (let i = 0; i < rowCandidates.length; i++) {
    const el = rowCandidates[i];
    if (el === current) continue;
    const r = getRect(el, rectCache);
    if (r.width <= 0 || r.height <= 0) continue;
    const cy = r.top + r.height / 2;
    const dy = cy - currCy;
    if (direction === 'down' && dy <= minVerticalDelta) continue;
    if (direction === 'up' && dy >= -minVerticalDelta) continue;

    const absDy = Math.abs(dy);
    const cx = r.left + r.width / 2;
    directional.push({ el, rect: r, cx, cy, absDy });
    if (absDy < nearestAbsDy) {
      nearestAbsDy = absDy;
      nearestRect = r;
      nearestCy = cy;
    }
  }

  if (directional.length === 0 || !nearestRect) return null;

  const targetX = preferredX ?? currCx;
  let best: HTMLElement | null = null;
  let bestHorizDist = Number.POSITIVE_INFINITY;
  let bestVertTie = Number.POSITIVE_INFINITY;

  for (let i = 0; i < directional.length; i++) {
    const item = directional[i];
    const overlapWithBand =
      Math.min(nearestRect.bottom, item.rect.bottom) - Math.max(nearestRect.top, item.rect.top);
    const minBandH = Math.min(nearestRect.height, item.rect.height);
    const inAdjacentBand =
      overlapWithBand > minBandH * 0.3 ||
      Math.abs(item.cy - nearestCy) <= Math.max(12, minBandH * 0.5);

    if (!inAdjacentBand) continue;

    const horizDist = Math.abs(item.cx - targetX);
    if (
      horizDist < bestHorizDist - 1 ||
      (Math.abs(horizDist - bestHorizDist) <= 1 && item.absDy < bestVertTie)
    ) {
      bestHorizDist = horizDist;
      bestVertTie = item.absDy;
      best = item.el;
    }
  }

  return best;
}

function findNextGeometric(
  current: HTMLElement,
  direction: 'up' | 'down' | 'left' | 'right',
  candidates: HTMLElement[],
  rectCache?: Map<HTMLElement, DOMRect>
): HTMLElement | null {
  const currRect = getRect(current, rectCache);
  const currCx = currRect.left + currRect.width / 2;
  const currCy = currRect.top + currRect.height / 2;

  let bestEl: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (el === current) continue;
    const rect = getRect(el, rectCache);
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dx = cx - currCx;
    const dy = cy - currCy;

    let isValidDirection = false;
    let primaryDist = 0;
    let secondaryDist = 0;
    let hasPerpendicularOverlap = false;

    if (direction === 'right') {
      isValidDirection = dx > 8;
      primaryDist = dx;
      secondaryDist = Math.abs(dy);
      hasPerpendicularOverlap =
        Math.min(currRect.bottom, rect.bottom) - Math.max(currRect.top, rect.top) > 6;
    } else if (direction === 'left') {
      isValidDirection = dx < -8;
      primaryDist = -dx;
      secondaryDist = Math.abs(dy);
      hasPerpendicularOverlap =
        Math.min(currRect.bottom, rect.bottom) - Math.max(currRect.top, rect.top) > 6;
    } else if (direction === 'down') {
      isValidDirection = dy > 8;
      primaryDist = dy;
      secondaryDist = Math.abs(dx);
      hasPerpendicularOverlap =
        Math.min(currRect.right, rect.right) - Math.max(currRect.left, rect.left) > 6;
    } else {
      isValidDirection = dy < -8;
      primaryDist = -dy;
      secondaryDist = Math.abs(dx);
      hasPerpendicularOverlap =
        Math.min(currRect.right, rect.right) - Math.max(currRect.left, rect.left) > 6;
    }

    if (!isValidDirection) continue;

    const alignmentPenalty = hasPerpendicularOverlap ? secondaryDist * 0.45 : secondaryDist * 2.6;
    const score = primaryDist + alignmentPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestEl = el;
    }
  }

  return bestEl;
}

interface RowFocusMemory {
  tvId?: string;
  index: number;
  colIndex?: number;
  centerX: number;
}

function recordRowFocus(
  el: HTMLElement,
  rowMemory: Map<string, RowFocusMemory>,
  knownItems?: HTMLElement[],
  rectCache?: Map<HTMLElement, DOMRect>
) {
  const rowEl = el.closest<HTMLElement>('[data-tv-row]');
  if (!rowEl) return;
  const rowKey = rowEl.dataset.tvRow;
  if (!rowKey) return;
  if (rowEl.dataset.tvNoMemory === 'true') {
    rowMemory.delete(rowKey);
    return;
  }

  const items = knownItems || getRowItemsFast(rowEl);
  const index = items.indexOf(el);
  if (index === -1) return;

  const rect = getRect(el, rectCache);
  const centerX = rect.left + rect.width / 2;
  let colIndex: number | undefined;

  if (rowEl.dataset.tvRowType === 'grid') {
    const currCy = rect.top + rect.height / 2;
    const band = items
      .filter((item) => {
        const itemRect = getRect(item, rectCache);
        if (itemRect.width <= 0 || itemRect.height <= 0) return false;
        const overlapY =
          Math.min(rect.bottom, itemRect.bottom) - Math.max(rect.top, itemRect.top);
        const minH = Math.min(rect.height, itemRect.height);
        const itemCy = itemRect.top + itemRect.height / 2;
        return overlapY > minH * 0.3 || Math.abs(itemCy - currCy) < Math.max(12, minH * 0.5);
      })
      .sort((a, b) => getRect(a, rectCache).left - getRect(b, rectCache).left);
    const col = band.indexOf(el);
    if (col !== -1) {
      colIndex = col;
    }
  }

  rowMemory.set(rowKey, {
    tvId: el.dataset.tvId,
    index,
    colIndex,
    centerX,
  });
}

function restoreRowFocus(
  targetEntry: { rowEl: HTMLElement; items: HTMLElement[] },
  direction: 'up' | 'down',
  fallbackCenterX: number,
  rowMemory: Map<string, RowFocusMemory>,
  rectCache?: Map<HTMLElement, DOMRect>
): HTMLElement | null {
  const { rowEl, items } = targetEntry;
  if (items.length === 0) return null;

  const noMemory = rowEl.dataset.tvNoMemory === 'true';
  const rowKey = rowEl.dataset.tvRow;
  const saved = !noMemory && rowKey ? rowMemory.get(rowKey) : undefined;

  if (rowEl.dataset.tvRowType === 'grid') {
    let edgeY = direction === 'down' ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    for (let i = 0; i < items.length; i++) {
      const top = getRect(items[i], rectCache).top;
      if (direction === 'down' ? top < edgeY : top > edgeY) {
        edgeY = top;
      }
    }
    const edgeItems = items
      .filter((el) => Math.abs(getRect(el, rectCache).top - edgeY) < 18)
      .sort((a, b) => getRect(a, rectCache).left - getRect(b, rectCache).left);
    const pool = edgeItems.length > 0 ? edgeItems : items;

    if (saved) {
      if (saved.tvId) {
        const byId = pool.find((el) => el.dataset.tvId === saved.tvId);
        if (byId) return byId;
      }
      if (saved.colIndex !== undefined && saved.colIndex >= 0 && pool.length > 0) {
        return pool[Math.min(saved.colIndex, pool.length - 1)];
      }
      return pickClosestHorizontally(pool, saved.centerX, rectCache);
    }

    return pickClosestHorizontally(pool, fallbackCenterX, rectCache);
  }

  const isVirtualized = rowEl.dataset.tvVirtualized === 'true';

  if (saved) {
    if (saved.tvId) {
      const byId = items.find((el) => el.dataset.tvId === saved.tvId);
      if (byId && getRect(byId, rectCache).width > 0) return byId;
    }
    if (!isVirtualized && saved.index >= 0) {
      const byIndex = items[Math.min(saved.index, items.length - 1)];
      if (byIndex && getRect(byIndex, rectCache).width > 0) return byIndex;
    }
    return pickClosestHorizontally(items, saved.centerX, rectCache);
  }

  return pickClosestHorizontally(items, fallbackCenterX, rectCache);
}

function getVisibleRows(scopeSelector?: string): HTMLElement[] {
  const root: ParentNode = scopeSelector
    ? document.querySelector(scopeSelector) || document
    : document;
  const rawRows = root.querySelectorAll<HTMLElement>('[data-tv-row]');
  const visible: HTMLElement[] = [];
  for (let i = 0; i < rawRows.length; i++) {
    const rowEl = rawRows[i];
    if (isLayoutVisible(rowEl) && !isHiddenByAncestors(rowEl)) {
      visible.push(rowEl);
    }
  }
  return visible;
}

function findNextElement(
  current: HTMLElement | null,
  direction: 'up' | 'down' | 'left' | 'right',
  scopeSelector: string | undefined,
  rowMemory: Map<string, RowFocusMemory>,
  rectCache: Map<HTMLElement, DOMRect>,
  gridPreferredX: number | null
): { next: HTMLElement | null; nextRowItems?: HTMLElement[]; hasAnyCandidates?: boolean; stayedInSameGrid?: boolean } {
  const currentRow = current?.isConnected ? current.closest<HTMLElement>('[data-tv-row]') : null;

  if (current && currentRow && !isHiddenByAncestors(currentRow) && isLayoutVisible(currentRow)) {
    const isGrid = currentRow.dataset.tvRowType === 'grid';
    const currentItems = getRowItemsFast(currentRow);
    const allowHorizontalExit = currentRow.dataset.tvAllowHorizontalExit === 'true';
    const currentPane = currentRow.closest<HTMLElement>('[data-tv-pane]');

    const tryHorizontalPaneExit = (): HTMLElement | null => {
      if (!allowHorizontalExit) return null;
      const allCandidates = getFocusableElements(scopeSelector, rectCache);
      const externalCandidates = allCandidates.filter((el) => {
        if (currentPane) {
          return !currentPane.contains(el) && Boolean(el.closest('[data-tv-pane]'));
        }
        return !currentRow.contains(el);
      });
      if (externalCandidates.length === 0) return null;
      return findNextGeometric(current, direction, externalCandidates, rectCache);
    };

    // Ruta rápida horizontal O(1) dentro de filas estándar (sin medir todo el documento)
    if (!isGrid && (direction === 'left' || direction === 'right')) {
      const currIdx = currentItems.indexOf(current);
      if (currIdx !== -1) {
        const currRect = getRect(current, rectCache);
        const currCx = currRect.left + currRect.width / 2;
        const step = direction === 'right' ? 1 : -1;

        for (let i = currIdx + step; i >= 0 && i < currentItems.length; i += step) {
          const cand = currentItems[i];
          const r = getRect(cand, rectCache);
          if (r.width <= 0 || r.height <= 0) continue;
          const cx = r.left + r.width / 2;
          if (direction === 'right' ? cx > currCx + 4 : cx < currCx - 4) {
            return { next: cand, nextRowItems: currentItems, hasAnyCandidates: true };
          }
        }

        // Respaldo geométrico dentro de la fila si hubiese reordenamiento CSS
        const directional = currentItems.filter((el) => {
          if (el === current) return false;
          const r = getRect(el, rectCache);
          if (r.width <= 0 || r.height <= 0) return false;
          const cx = r.left + r.width / 2;
          return direction === 'right' ? cx > currCx + 4 : cx < currCx - 4;
        });
        const inRow = pickClosestHorizontally(directional, currCx, rectCache);
        if (inRow) {
          return {
            next: inRow,
            nextRowItems: currentItems,
            hasAnyCandidates: true,
          };
        }
        return {
          next: tryHorizontalPaneExit(),
          hasAnyCandidates: true,
        };
      }
    }

    if (isGrid && (direction === 'left' || direction === 'right')) {
      const inGrid = findNextInGrid(current, direction, currentItems, rectCache);
      return {
        next: inGrid || tryHorizontalPaneExit(),
        nextRowItems: inGrid ? currentItems : undefined,
        hasAnyCandidates: true,
        stayedInSameGrid: Boolean(inGrid),
      };
    }

    if (isGrid) {
      const insideGrid = findNextInGrid(current, direction, currentItems, rectCache, gridPreferredX);
      if (insideGrid) {
        return {
          next: insideGrid,
          nextRowItems: currentItems,
          hasAnyCandidates: true,
          stayedInSameGrid: true,
        };
      }
    }

    if (direction === 'left' || direction === 'right') {
      return { next: tryHorizontalPaneExit(), hasAnyCandidates: true };
    }

    // Navegación vertical: solo inspecciona filas visibles dentro del mismo panel o compartidas
    const visibleRows = getVisibleRows(scopeSelector);
    const scopedRows = currentPane
      ? visibleRows.filter((r) => {
          const pane = r.closest<HTMLElement>('[data-tv-pane]');
          return pane === currentPane || pane === null;
        })
      : visibleRows;

    const rowIndex = scopedRows.indexOf(currentRow);
    if (rowIndex !== -1) {
      recordRowFocus(current, rowMemory, currentItems, rectCache);

      const currRect = getRect(current, rectCache);
      const currCx = currRect.left + currRect.width / 2;

      // Al bajar desde una barra superior compartida hacia paneles lado a lado, elegir el panel alineado horizontalmente
      if (!currentPane && direction === 'down') {
        const paneFirstRow = new Map<HTMLElement, { rowEl: HTMLElement; items: HTMLElement[] }>();
        for (let idx = rowIndex + 1; idx < scopedRows.length; idx++) {
          const candRow = scopedRows[idx];
          const pane = candRow.closest<HTMLElement>('[data-tv-pane]');
          if (!pane) break;
          if (paneFirstRow.has(pane)) continue;
          const items = getRowItemsFast(candRow);
          if (items.length > 0) {
            paneFirstRow.set(pane, { rowEl: candRow, items });
          }
        }

        if (paneFirstRow.size > 1) {
          let bestEntry: { rowEl: HTMLElement; items: HTMLElement[] } | null = null;
          let bestScore = Number.POSITIVE_INFINITY;
          for (const [pane, entry] of paneFirstRow.entries()) {
            const paneRect = getRect(pane, rectCache);
            const rowRect = getRect(entry.rowEl, rectCache);
            const horizDist =
              currCx < paneRect.left
                ? paneRect.left - currCx
                : currCx > paneRect.right
                  ? currCx - paneRect.right
                  : 0;
            const vertDist = Math.max(0, rowRect.top - currRect.bottom);
            const score = vertDist + horizDist * 1.5;
            if (score < bestScore) {
              bestScore = score;
              bestEntry = entry;
            }
          }
          if (bestEntry) {
            const restored = restoreRowFocus(
              bestEntry,
              'down',
              currCx,
              rowMemory,
              rectCache
            );
            if (restored) {
              return { next: restored, nextRowItems: bestEntry.items, hasAnyCandidates: true };
            }
          }
        }
      }

      const step = direction === 'up' ? -1 : 1;
      for (let idx = rowIndex + step; idx >= 0 && idx < scopedRows.length; idx += step) {
        const targetRow = scopedRows[idx];
        const targetItems = getRowItemsFast(targetRow);
        if (targetItems.length === 0) continue;

        const restored = restoreRowFocus(
          { rowEl: targetRow, items: targetItems },
          direction,
          currCx,
          rowMemory,
          rectCache
        );
        if (restored) {
          return { next: restored, nextRowItems: targetItems, hasAnyCandidates: true };
        }
      }

      return { next: null, hasAnyCandidates: true };
    }
  }

  // Ruta general para modales/vistas sin data-tv-row o cuando el foco se perdió
  const candidates = getFocusableElements(scopeSelector, rectCache);
  if (candidates.length === 0) return { next: null, hasAnyCandidates: false };
  if (!current || !candidates.includes(current)) {
    return {
      next: candidates.find((c) => c.dataset.tvInitial === 'true') || candidates[0],
      hasAnyCandidates: true,
    };
  }
  return {
    next: findNextGeometric(current, direction, candidates, rectCache),
    hasAnyCandidates: true,
  };
}

interface AxisScrollAnim {
  startPos: number;
  current: number;
  target: number;
  startTime: number;
  duration: number;
  retargeted: boolean;
  rafId: number;
  isAnimating: boolean;
}

const verticalScrollAnims = new WeakMap<HTMLElement, AxisScrollAnim>();
const horizontalScrollAnims = new WeakMap<HTMLElement, AxisScrollAnim>();
const boundScrollInterruptContainers = new WeakSet<HTMLElement>();

// Curva ease-out inmediata sin arranque lento: f(0)=0, f(1)=1
function evalScrollCurve(t: number, retargeted: boolean): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const inv = 1 - t;
  return retargeted ? 1 - inv * inv : 1 - inv * inv * inv;
}

function cancelAxisAnimation(container: HTMLElement, axis: 'top' | 'left') {
  const store = axis === 'top' ? verticalScrollAnims : horizontalScrollAnims;
  const anim = store.get(container);
  if (anim && anim.isAnimating) {
    if (anim.rafId) window.cancelAnimationFrame(anim.rafId);
    anim.isAnimating = false;
    anim.rafId = 0;
    const pos = axis === 'top' ? container.scrollTop : container.scrollLeft;
    anim.current = pos;
    anim.target = pos;
  }
}

function ensureInterruptListeners(container: HTMLElement) {
  if (boundScrollInterruptContainers.has(container)) return;
  boundScrollInterruptContainers.add(container);

  const cancelAnims = () => {
    cancelAxisAnimation(container, 'top');
    cancelAxisAnimation(container, 'left');
  };

  container.addEventListener('wheel', cancelAnims, { passive: true });
  container.addEventListener('touchstart', cancelAnims, { passive: true });
}

function getPendingScrollDelta(container: HTMLElement, axis: 'top' | 'left'): number {
  const store = axis === 'top' ? verticalScrollAnims : horizontalScrollAnims;
  const anim = store.get(container);
  if (!anim || !anim.isAnimating) return 0;
  const currentPos = axis === 'top' ? container.scrollTop : container.scrollLeft;
  return anim.target - currentPos;
}

function animateContainerAxis(
  container: HTMLElement,
  axis: 'top' | 'left',
  targetPos: number,
  maxPos: number,
  instant = false
) {
  const clampedTarget = Math.min(maxPos, Math.max(0, targetPos));
  const store = axis === 'top' ? verticalScrollAnims : horizontalScrollAnims;
  const existing = store.get(container);

  if (instant || prefersReducedMotion()) {
    if (existing?.isAnimating && existing.rafId) {
      window.cancelAnimationFrame(existing.rafId);
      existing.isAnimating = false;
      existing.rafId = 0;
    }
    if (axis === 'top') {
      container.scrollTop = clampedTarget;
    } else {
      container.scrollLeft = clampedTarget;
    }
    return;
  }

  ensureInterruptListeners(container);

  const currentActual = axis === 'top' ? container.scrollTop : container.scrollLeft;
  const wasAnimating = Boolean(existing?.isAnimating);

  // Si ya vamos exactamente hacia ese destino, evitar reiniciar la animación
  if (wasAnimating && existing && Math.abs(clampedTarget - existing.target) < 0.75) {
    return;
  }

  if (Math.abs(clampedTarget - currentActual) < 0.75) {
    if (existing?.isAnimating && existing.rafId) {
      window.cancelAnimationFrame(existing.rafId);
      existing.isAnimating = false;
      existing.rafId = 0;
    }
    if (axis === 'top') {
      container.scrollTop = clampedTarget;
    } else {
      container.scrollLeft = clampedTarget;
    }
    return;
  }

  // Cancelación limpia del frame previo antes de reprogramar hacia el nuevo objetivo
  if (existing?.rafId) {
    window.cancelAnimationFrame(existing.rafId);
    existing.rafId = 0;
  }

  // Transiciones rápidas y fluidas (~80-135 ms) para TV sin sensación pesada
  const duration = axis === 'top' ? (wasAnimating ? 85 : 135) : wasAnimating ? 58 : 78;
  const now = performance.now();

  const anim: AxisScrollAnim = existing || {
    startPos: currentActual,
    current: currentActual,
    target: clampedTarget,
    startTime: now,
    duration,
    retargeted: wasAnimating,
    rafId: 0,
    isAnimating: false,
  };

  anim.startPos = currentActual;
  anim.current = currentActual;
  anim.target = clampedTarget;
  anim.startTime = now;
  anim.duration = duration;
  anim.retargeted = wasAnimating;
  anim.isAnimating = true;
  store.set(container, anim);

  const step = (frameNow: number) => {
    if (!anim.isAnimating || !container.isConnected) {
      anim.isAnimating = false;
      anim.rafId = 0;
      return;
    }

    const elapsed = frameNow - anim.startTime;
    const progress = Math.min(1, Math.max(0, elapsed / anim.duration));
    const eased = evalScrollCurve(progress, anim.retargeted);
    const nextPos = anim.startPos + (anim.target - anim.startPos) * eased;
    anim.current = nextPos;

    if (axis === 'top') {
      container.scrollTop = nextPos;
    } else {
      container.scrollLeft = nextPos;
    }

    if (progress >= 1) {
      anim.current = anim.target;
      anim.isAnimating = false;
      anim.rafId = 0;
      return;
    }

    anim.rafId = window.requestAnimationFrame(step);
  };

  anim.rafId = window.requestAnimationFrame(step);
}

export function smoothScrollVerticalTo(
  container: HTMLElement,
  targetTop: number,
  instant = false
) {
  const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
  animateContainerAxis(container, 'top', targetTop, maxTop, instant);
}

function findVerticalScrollContainer(el: HTMLElement): HTMLElement | null {
  const tagged = el.closest<HTMLElement>('[data-tv-scroll-container="true"]');
  if (tagged) return tagged;

  let curr = el.parentElement;
  while (curr && curr !== document.body && curr !== document.documentElement) {
    if (curr.scrollHeight > curr.clientHeight) {
      const overflowY = window.getComputedStyle(curr).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        return curr;
      }
    }
    curr = curr.parentElement;
  }
  return null;
}

function findHorizontalRail(el: HTMLElement): HTMLElement | null {
  const row = el.closest<HTMLElement>('[data-tv-row]');
  if (row && row.scrollWidth > row.clientWidth + 4) {
    return row;
  }
  return null;
}

interface ScrollPlan {
  vParent: HTMLElement | null;
  nextScrollTop: number | null;
  maxScrollTop: number;
  hRail: HTMLElement | null;
  nextScrollLeft: number | null;
  maxScrollLeft: number;
}

// Fase 1 pura: todas las lecturas geométricas juntas antes de mutar DOM o foco
function computeScrollPlan(
  el: HTMLElement,
  rectCache?: Map<HTMLElement, DOMRect>
): ScrollPlan {
  const visualBox = el.querySelector<HTMLElement>('[data-tv-focus-box="true"]') || el;
  const vParent = findVerticalScrollContainer(el);
  const hRail = findHorizontalRail(el);

  let nextScrollTop: number | null = null;
  let maxScrollTop = 0;
  let nextScrollLeft: number | null = null;
  let maxScrollLeft = 0;

  const boxRect = getRect(visualBox, rectCache);

  if (vParent) {
    maxScrollTop = Math.max(0, vParent.scrollHeight - vParent.clientHeight);
    const pendingY = getPendingScrollDelta(vParent, 'top');
    const projectedTop = boxRect.top - pendingY;
    const projectedBottom = boxRect.bottom - pendingY;
    const effectiveScrollTop = vParent.scrollTop + pendingY;

    if (el.closest('[data-tv-scroll-top="true"]')) {
      if (effectiveScrollTop > 1) {
        nextScrollTop = 0;
      }
    } else {
      const parentRect = getRect(vParent, rectCache);
      const hasFixedTopbar =
        vParent.dataset.tvHasTopbar === 'true' ||
        (parentRect.top <= 8 && parentRect.width >= window.innerWidth * 0.75);
      const topSafeMargin = hasFixedTopbar ? 88 : 16;
      const bottomSafeMargin = 24;
      const needsScrollDown = projectedBottom > parentRect.bottom - bottomSafeMargin;
      const needsScrollUp = projectedTop < parentRect.top + topSafeMargin;

      if (needsScrollDown || needsScrollUp) {
        const minInset = hasFixedTopbar ? 112 : 24;
        const maxInset = hasFixedTopbar ? 154 : 92;
        const desiredTop =
          parentRect.top +
          Math.max(minInset, Math.min(maxInset, (parentRect.height - boxRect.height) * 0.24));
        const deltaY = projectedTop - desiredTop;
        const rawNext = effectiveScrollTop + deltaY;
        nextScrollTop = Math.min(maxScrollTop, Math.max(0, rawNext < 24 ? 0 : rawNext));
      }
    }
  }

  if (hRail) {
    maxScrollLeft = Math.max(0, hRail.scrollWidth - hRail.clientWidth);
    const pendingX = getPendingScrollDelta(hRail, 'left');
    const railRect = getRect(hRail, rectCache);
    const projectedLeft = boxRect.left - pendingX;
    const projectedRight = boxRect.right - pendingX;
    const boxCenter = projectedLeft + boxRect.width / 2;
    const railCenter = railRect.left + railRect.width / 2;
    const deltaX = boxCenter - railCenter;
    const clippedEdge =
      projectedLeft < railRect.left + 12 || projectedRight > railRect.right - 12;

    if (Math.abs(deltaX) > 20 || clippedEdge) {
      const effectiveScrollLeft = hRail.scrollLeft + pendingX;
      nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, effectiveScrollLeft + deltaX));
    }
  }

  return {
    vParent,
    nextScrollTop,
    maxScrollTop,
    hRail,
    nextScrollLeft,
    maxScrollLeft,
  };
}

function applyScrollPlan(plan: ScrollPlan, instant = false) {
  if (plan.vParent && plan.nextScrollTop !== null) {
    animateContainerAxis(plan.vParent, 'top', plan.nextScrollTop, plan.maxScrollTop, instant);
  }
  if (plan.hRail && plan.nextScrollLeft !== null) {
    animateContainerAxis(plan.hRail, 'left', plan.nextScrollLeft, plan.maxScrollLeft, instant);
  }
}

export function focusElementById(id: string): boolean {
  const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id;
  const el = document.querySelector<HTMLElement>(`[data-tv-id="${escapedId}"]`);
  if (el && !isHiddenByAncestors(el) && isLayoutVisible(el)) {
    const plan = computeScrollPlan(el);
    applyScrollPlan(plan, false);
    el.focus({ preventScroll: true });
    return true;
  }
  return false;
}

export function focusClosestInRow(
  rowEl: HTMLElement | null,
  targetX?: number,
  fallbackId?: string
): boolean {
  if (!rowEl || isHiddenByAncestors(rowEl) || !isLayoutVisible(rowEl)) return false;
  const items = getRowItemsFast(rowEl);
  if (items.length === 0) return false;

  if (targetX !== undefined) {
    const closest = pickClosestHorizontally(items, targetX);
    if (closest) {
      closest.focus({ preventScroll: true });
      return true;
    }
  }

  if (fallbackId) {
    const byId = items.find((item) => item.dataset.tvId === fallbackId);
    if (byId) {
      byId.focus({ preventScroll: true });
      return true;
    }
  }

  items[0].focus({ preventScroll: true });
  return true;
}

export function useSpatialNavigation({
  enabled = true,
  onBack,
  onReachTopBoundary,
  scopeSelector,
}: SpatialNavigationOptions) {
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const pendingLongPressTargetRef = useRef<HTMLElement | null>(null);
  const enabledAtRef = useRef<number>(0);
  const lastActivationAtRef = useRef<number>(0);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const onReachTopBoundaryRef = useRef(onReachTopBoundary);
  onReachTopBoundaryRef.current = onReachTopBoundary;
  const rowMemoryRef = useRef<Map<string, RowFocusMemory>>(new Map());
  const lastFocusedRowKeyRef = useRef<string | null>(null);
  const lastPointerDownAtRef = useRef<number>(0);
  const lastRememberedElRef = useRef<HTMLElement | null>(null);
  const lastRememberedIdRef = useRef<string | null>(null);
  const lastCenterXRef = useRef<number | null>(null);
  const gridPreferredXRef = useRef<number | null>(null);
  const programmaticFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const memory = rowMemoryRef.current;
    return () => {
      memory.clear();
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      pendingLongPressTargetRef.current = null;
      longPressTriggeredRef.current = false;
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      return;
    }

    enabledAtRef.current = performance.now();
    pendingLongPressTargetRef.current = null;
    longPressTriggeredRef.current = false;

    const rememberTarget = (
      el: HTMLElement,
      knownItems?: HTMLElement[],
      rectCache?: Map<HTMLElement, DOMRect>
    ) => {
      lastRememberedElRef.current = el;
      lastRememberedIdRef.current = el.dataset.tvId || null;
      const rect = getRect(el, rectCache);
      if (rect.width > 0) {
        lastCenterXRef.current = rect.left + rect.width / 2;
      }
      recordRowFocus(el, rowMemoryRef.current, knownItems, rectCache);
      const rowKey = el.closest<HTMLElement>('[data-tv-row]')?.dataset.tvRow;
      if (rowKey) {
        lastFocusedRowKeyRef.current = rowKey;
      }
    };

    // Traspaso de foco inmediato (0 ms de espera) sincronizado con scroll de ~110-135 ms
    const navigateToTarget = (
      next: HTMLElement,
      knownItems?: HTMLElement[],
      rectCache?: Map<HTMLElement, DOMRect>
    ) => {
      const plan = computeScrollPlan(next, rectCache);
      rememberTarget(next, knownItems, rectCache);
      applyScrollPlan(plan, false);

      programmaticFocusRef.current = next;
      next.focus({ preventScroll: true });
    };

    const restoreAfterDomChange = (): HTMLElement | null => {
      const rectCache = new Map<HTMLElement, DOMRect>();
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        active !== document.body &&
        active.isConnected &&
        active.dataset.tvFocusable === 'true' &&
        isLayoutVisible(active) &&
        isVisibleFocusable(active, rectCache)
      ) {
        return active;
      }

      if (lastRememberedIdRef.current) {
        const root: ParentNode = scopeSelector
          ? document.querySelector(scopeSelector) || document
          : document;
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(lastRememberedIdRef.current)
            : lastRememberedIdRef.current;
        const byId = root.querySelector<HTMLElement>(`[data-tv-id="${escaped}"]`);
        if (byId && isLayoutVisible(byId) && isVisibleFocusable(byId, rectCache)) {
          navigateToTarget(byId, undefined, rectCache);
          return byId;
        }
      }

      const visibleRows = getVisibleRows(scopeSelector);
      if (lastFocusedRowKeyRef.current && visibleRows.length > 0) {
        const preferredKey =
          lastFocusedRowKeyRef.current === 'series' &&
          !visibleRows.some((r) => r.dataset.tvRow === 'series')
            ? 'series-filters'
            : lastFocusedRowKeyRef.current;

        const targetRow = visibleRows.find((r) => r.dataset.tvRow === preferredKey);
        if (targetRow) {
          const items = getRowItemsFast(targetRow);
          if (items.length > 0) {
            const saved = rowMemoryRef.current.get(preferredKey);
            const restored = restoreRowFocus(
              { rowEl: targetRow, items },
              'down',
              saved?.centerX ?? lastCenterXRef.current ?? window.innerWidth * 0.25,
              rowMemoryRef.current,
              rectCache
            );
            if (restored) {
              navigateToTarget(restored, items, rectCache);
              return restored;
            }
          }
        }
      }

      const candidates = getFocusableElements(scopeSelector, rectCache);
      if (candidates.length === 0) return null;
      const preferred =
        candidates.find((c) => c.dataset.tvInitial === 'true') || candidates[0];
      navigateToTarget(preferred, undefined, rectCache);
      return preferred;
    };

    const ensureFocus = (): HTMLElement | null => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        active !== document.body &&
        active.isConnected &&
        active.dataset.tvFocusable === 'true' &&
        isLayoutVisible(active) &&
        isVisibleFocusable(active)
      ) {
        if (lastRememberedElRef.current !== active) {
          rememberTarget(active);
        }
        return active;
      }
      return restoreAfterDomChange();
    };

    const rafId = window.requestAnimationFrame(() => {
      ensureFocus();
    });
    let mutationRafId = 0;
    let focusRecoveryRafId = 0;
    let focusRecoveryTimerId = 0;

    const getScopeRoot = () =>
      scopeSelector ? document.querySelector(scopeSelector) || document.body : document.body;

    const initialScopeRoot = getScopeRoot();

    const hasValidScopedFocus = () => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !active.isConnected) return false;
      if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') return true;
      if (active.dataset.tvFocusable !== 'true') return false;
      const scopeRoot = getScopeRoot();
      if (scopeRoot !== document.body && !scopeRoot.contains(active)) return false;
      return isLayoutVisible(active) && isVisibleFocusable(active);
    };

    const scheduleFocusRecovery = () => {
      if (!focusRecoveryRafId) {
        focusRecoveryRafId = window.requestAnimationFrame(() => {
          focusRecoveryRafId = 0;
          if (!hasValidScopedFocus()) {
            restoreAfterDomChange();
          }
        });
      }
      if (focusRecoveryTimerId) {
        window.clearTimeout(focusRecoveryTimerId);
      }
      focusRecoveryTimerId = window.setTimeout(() => {
        focusRecoveryTimerId = 0;
        if (!hasValidScopedFocus()) {
          restoreAfterDomChange();
        }
      }, 80);
    };

    const observer =
      typeof MutationObserver !== 'undefined' && initialScopeRoot
        ? new MutationObserver(() => {
            if (hasValidScopedFocus()) {
              return;
            }
            if (mutationRafId) return;
            mutationRafId = window.requestAnimationFrame(() => {
              mutationRafId = 0;
              if (!hasValidScopedFocus()) {
                restoreAfterDomChange();
              }
            });
          })
        : null;

    observer?.observe(initialScopeRoot, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'aria-hidden', 'data-tv-hidden', 'tabindex'],
    });

    const handlePointerDown = () => {
      lastPointerDownAtRef.current = Date.now();
    };

    const handleFocusOut = (e: FocusEvent) => {
      const nextTarget = e.relatedTarget as HTMLElement | null;
      if (
        nextTarget &&
        (nextTarget.tagName === 'INPUT' || nextTarget.tagName === 'TEXTAREA')
      ) {
        return;
      }
      const scopeRoot = getScopeRoot();
      if (!nextTarget || (scopeRoot !== document.body && !scopeRoot.contains(nextTarget))) {
        scheduleFocusRecovery();
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.dataset.tvFocusable !== 'true') return;

      if (programmaticFocusRef.current === target) {
        programmaticFocusRef.current = null;
        return;
      }
      programmaticFocusRef.current = null;

      if (scopeSelector) {
        const rootNode = document.querySelector(scopeSelector);
        if (rootNode && !rootNode.contains(target)) return;
      }

      const isNewTarget = lastRememberedElRef.current !== target;
      if (isNewTarget) {
        rememberTarget(target);
      }

      const fromPointer = Date.now() - lastPointerDownAtRef.current < 320;
      if (!fromPointer && isNewTarget) {
        const plan = computeScrollPlan(target);
        applyScrollPlan(plan, false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isTextInput =
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') &&
        (active as HTMLInputElement).type !== 'button';

      const key = e.key;
      const code = e.keyCode;

      if (key === 'Escape' || key === 'BrowserBack' || key === 'GoBack' || code === 4) {
        e.preventDefault();
        e.stopPropagation();
        if (isTextInput) {
          active.blur();
        }
        onBackRef.current?.();
        return;
      }

      if (key === 'Backspace' && !isTextInput) {
        e.preventDefault();
        e.stopPropagation();
        onBackRef.current?.();
        return;
      }

      if (isTextInput && key !== 'ArrowUp' && key !== 'ArrowDown') {
        return;
      }

      let direction: 'up' | 'down' | 'left' | 'right' | null = null;
      if (key === 'ArrowUp' || code === 19) direction = 'up';
      else if (key === 'ArrowDown' || code === 20) direction = 'down';
      else if (key === 'ArrowLeft' || code === 21) direction = 'left';
      else if (key === 'ArrowRight' || code === 22) direction = 'right';

      if (direction) {
        e.preventDefault();
        e.stopPropagation();
        if (!hasValidScopedFocus()) {
          const recovered = restoreAfterDomChange();
          if (recovered) {
            return;
          }
        }
        const rectCache = new Map<HTMLElement, DOMRect>();
        const activeRow = active?.closest<HTMLElement>('[data-tv-row]');
        const activeIsGrid = activeRow?.dataset.tvRowType === 'grid';

        if (activeIsGrid && (direction === 'up' || direction === 'down')) {
          if (gridPreferredXRef.current === null && active) {
            const activeRect = getRect(active, rectCache);
            gridPreferredXRef.current = activeRect.left + activeRect.width / 2;
          }
        } else {
          gridPreferredXRef.current = null;
        }

        const { next, nextRowItems, hasAnyCandidates, stayedInSameGrid } = findNextElement(
          active,
          direction,
          scopeSelector,
          rowMemoryRef.current,
          rectCache,
          gridPreferredXRef.current
        );
        if (next) {
          if (!stayedInSameGrid) {
            gridPreferredXRef.current = null;
          }
          navigateToTarget(next, nextRowItems, rectCache);
        } else if (direction === 'up' && onReachTopBoundaryRef.current) {
          gridPreferredXRef.current = null;
          const activeRect = active ? getRect(active, rectCache) : null;
          const centerX = activeRect
            ? activeRect.left + activeRect.width / 2
            : window.innerWidth * 0.25;
          onReachTopBoundaryRef.current({ currentElement: active, centerX });
        } else if (hasAnyCandidates && (!active || !active.isConnected || active === document.body)) {
          gridPreferredXRef.current = null;
          restoreAfterDomChange();
        }
        return;
      }

      if (key === 'ContextMenu' || key === 'F2' || key === 'm' || key === 'M') {
        if (active && active.dataset.tvFocusable === 'true') {
          e.preventDefault();
          e.stopPropagation();
          active.dispatchEvent(new CustomEvent('tv-longpress', { bubbles: true }));
        }
        return;
      }

      if (key === 'Enter' || key === ' ' || key === 'NumpadEnter' || code === 23 || code === 66) {
        if (active && active.dataset.tvFocusable === 'true') {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;

          const now = performance.now();
          if (now - enabledAtRef.current < 160) {
            pendingLongPressTargetRef.current = null;
            return;
          }

          longPressTriggeredRef.current = false;
          if (active.dataset.tvSupportsLongpress === 'true') {
            pendingLongPressTargetRef.current = active;
            if (longPressTimerRef.current) {
              window.clearTimeout(longPressTimerRef.current);
            }
            longPressTimerRef.current = window.setTimeout(() => {
              longPressTriggeredRef.current = true;
              pendingLongPressTargetRef.current = null;
              active.dispatchEvent(new CustomEvent('tv-longpress', { bubbles: true }));
            }, 480);
          } else {
            pendingLongPressTargetRef.current = null;
            if (now - lastActivationAtRef.current < 220) return;
            lastActivationAtRef.current = now;
            active.click();
          }
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const key = e.key;
      const code = e.keyCode;
      if (key === 'Enter' || key === ' ' || key === 'NumpadEnter' || code === 23 || code === 66) {
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        const pressedTarget = pendingLongPressTargetRef.current;
        pendingLongPressTargetRef.current = null;

        const active = document.activeElement as HTMLElement | null;
        if (
          pressedTarget &&
          active === pressedTarget &&
          pressedTarget.isConnected &&
          pressedTarget.dataset.tvFocusable === 'true' &&
          pressedTarget.dataset.tvSupportsLongpress === 'true' &&
          !longPressTriggeredRef.current
        ) {
          e.preventDefault();
          e.stopPropagation();
          const now = performance.now();
          if (now - lastActivationAtRef.current >= 220 && now - enabledAtRef.current >= 160) {
            lastActivationAtRef.current = now;
            pressedTarget.click();
          }
        }
        longPressTriggeredRef.current = false;
      }
    };

    const handleWindowBlur = () => {
      pendingLongPressTargetRef.current = null;
      longPressTriggeredRef.current = false;
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    const handleVisibilityRecover = () => {
      if (document.visibilityState === 'visible') {
        scheduleFocusRecovery();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown, { passive: true });
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    document.addEventListener('visibilitychange', handleVisibilityRecover);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', scheduleFocusRecovery);
    window.addEventListener('voraTvResume', scheduleFocusRecovery);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (mutationRafId) {
        window.cancelAnimationFrame(mutationRafId);
      }
      if (focusRecoveryRafId) {
        window.cancelAnimationFrame(focusRecoveryRafId);
      }
      if (focusRecoveryTimerId) {
        window.clearTimeout(focusRecoveryTimerId);
      }
      observer?.disconnect();
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      pendingLongPressTargetRef.current = null;
      longPressTriggeredRef.current = false;
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      document.removeEventListener('visibilitychange', handleVisibilityRecover);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', scheduleFocusRecovery);
      window.removeEventListener('voraTvResume', scheduleFocusRecovery);
      lastRememberedElRef.current = null;
      gridPreferredXRef.current = null;
    };
  }, [enabled, scopeSelector]);
}
