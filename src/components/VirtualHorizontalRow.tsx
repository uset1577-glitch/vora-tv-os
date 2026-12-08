import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

interface VirtualHorizontalRowProps<T> {
  items: readonly T[];
  itemWidth: number;
  gap?: number;
  overscan?: number;
  paddingX?: number;
  rowName: string;
  scrollTopTag?: boolean;
  rowRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
}

interface WindowRange {
  start: number;
  end: number;
}

function computeWindowRange(
  total: number,
  scrollLeft: number,
  viewportWidth: number,
  stride: number,
  paddingX: number,
  overscan: number,
  focusedIndex: number | null
): WindowRange {
  if (total <= 0) return { start: 0, end: -1 };

  const rawStart = Math.floor(Math.max(0, scrollLeft - paddingX) / stride);
  const visibleCount = Math.max(1, Math.ceil(viewportWidth / stride));

  let start = Math.max(0, rawStart - overscan);
  let end = Math.min(total - 1, rawStart + visibleCount - 1 + overscan);

  if (focusedIndex !== null && focusedIndex >= 0 && focusedIndex < total) {
    start = Math.min(start, Math.max(0, focusedIndex - overscan));
    end = Math.max(end, Math.min(total - 1, focusedIndex + overscan));
  }

  return { start, end };
}

export function VirtualHorizontalRow<T>({
  items,
  itemWidth,
  gap = 16,
  overscan = 2,
  paddingX = 16,
  rowName,
  scrollTopTag = false,
  rowRef,
  className = '',
  getKey,
  renderItem,
}: VirtualHorizontalRowProps<T>) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const containerRef = rowRef || internalRef;
  const stride = itemWidth + gap;

  const focusedIndexRef = useRef<number | null>(null);
  const viewportWidthRef = useRef<number>(
    typeof window !== 'undefined' ? Math.max(320, window.innerWidth - 64) : 1200
  );
  const rafRef = useRef(0);

  const [range, setRange] = useState<WindowRange>(() =>
    computeWindowRange(
      items.length,
      0,
      viewportWidthRef.current,
      stride,
      paddingX,
      overscan,
      null
    )
  );

  const syncRange = useCallback(
    (nextFocused?: number | null) => {
      const el = containerRef.current;
      const scrollLeft = el?.isConnected ? el.scrollLeft : 0;
      const viewportWidth = el?.isConnected && el.clientWidth > 0
        ? el.clientWidth
        : viewportWidthRef.current;
      viewportWidthRef.current = viewportWidth;

      const focusIdx = nextFocused !== undefined ? nextFocused : focusedIndexRef.current;
      const next = computeWindowRange(
        items.length,
        scrollLeft,
        viewportWidth,
        stride,
        paddingX,
        overscan,
        focusIdx
      );

      setRange((prev) =>
        prev.start === next.start && prev.end === next.end ? prev : next
      );
    },
    [containerRef, items.length, overscan, paddingX, stride]
  );

  const blurRafRef = useRef(0);

  useEffect(() => {
    if (focusedIndexRef.current !== null && focusedIndexRef.current >= items.length) {
      focusedIndexRef.current = items.length > 0 ? items.length - 1 : null;
    }
    syncRange();
  }, [items.length, syncRange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    syncRange();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        for (let i = 0; i < entries.length; i++) {
          const width = entries[i].contentRect.width;
          if (width > 0) {
            viewportWidthRef.current = width;
            syncRange();
          }
        }
      });
      resizeObserver.observe(el);
    }

    const handleScroll = () => {
      if (rafRef.current) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = 0;
        if (el.isConnected) {
          syncRange();
        }
      });
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      resizeObserver?.disconnect();
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (blurRafRef.current) {
        window.cancelAnimationFrame(blurRafRef.current);
        blurRafRef.current = 0;
      }
    };
  }, [containerRef, syncRange]);

  const visibleSlice = useMemo(() => {
    if (range.end < range.start || items.length === 0) return [];
    const safeStart = Math.max(0, Math.min(range.start, items.length - 1));
    const safeEnd = Math.max(safeStart, Math.min(range.end, items.length - 1));
    const slice: Array<{ item: T; index: number }> = [];
    for (let i = safeStart; i <= safeEnd; i++) {
      slice.push({ item: items[i], index: i });
    }
    return slice;
  }, [items, range.start, range.end]);

  const paddingLeft = paddingX + range.start * stride;
  const trailingCount = items.length > 0 ? Math.max(0, items.length - 1 - range.end) : 0;
  const paddingRight = paddingX + trailingCount * stride;

  return (
    <div
      ref={containerRef}
      data-tv-row={rowName}
      data-tv-virtualized="true"
      data-tv-scroll-top={scrollTopTag ? 'true' : undefined}
      onFocusCapture={(e) => {
        if (blurRafRef.current) {
          window.cancelAnimationFrame(blurRafRef.current);
          blurRafRef.current = 0;
        }
        const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
          '[data-tv-virtual-idx]'
        );
        const rawIdx = target?.dataset.tvVirtualIdx;
        if (rawIdx !== undefined) {
          const parsed = Number.parseInt(rawIdx, 10);
          if (!Number.isNaN(parsed) && focusedIndexRef.current !== parsed) {
            focusedIndexRef.current = parsed;
            if (parsed <= range.start + overscan || parsed >= range.end - overscan) {
              syncRange(parsed);
            }
          }
        }
      }}
      onBlurCapture={() => {
        if (blurRafRef.current) window.cancelAnimationFrame(blurRafRef.current);
        blurRafRef.current = window.requestAnimationFrame(() => {
          blurRafRef.current = 0;
          const el = containerRef.current;
          const active = document.activeElement;
          if (el && active && active !== document.body && !el.contains(active)) {
            if (focusedIndexRef.current !== null) {
              focusedIndexRef.current = null;
              syncRange(null);
            }
          }
        });
      }}
      style={{
        gap: `${gap}px`,
        paddingLeft: `${paddingLeft}px`,
        paddingRight: `${paddingRight}px`,
      }}
      className={`flex items-start overflow-x-auto no-scrollbar py-4 -mx-4 ${className}`}
    >
      {visibleSlice.map(({ item, index }) => (
        <div
          key={getKey(item, index)}
          data-tv-virtual-idx={index}
          className="shrink-0"
        >
          {renderItem(item, index)}
        </div>
      ))}
    </div>
  );
}
