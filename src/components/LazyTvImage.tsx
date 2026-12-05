import { memo, useEffect, useRef, useState, type ReactNode } from 'react';

interface LazyTvImageProps {
  src?: string;
  alt: string;
  width?: number;
  height?: number;
  eager?: boolean;
  rootMargin?: string;
  className?: string;
  fallback?: ReactNode;
  onError?: () => void;
}

export const LazyTvImage = memo(function LazyTvImage({
  src,
  alt,
  width,
  height,
  eager = false,
  rootMargin = '180px 280px',
  className = '',
  fallback = null,
  onError,
}: LazyTvImageProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const [inView, setInView] = useState(eager);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    if (eager) {
      setInView(true);
      return;
    }

    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            if (!cancelled) {
              setInView(true);
            }
            observer.disconnect();
            break;
          }
        }
      },
      {
        root: null,
        rootMargin,
        threshold: 0.01,
      }
    );

    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [eager, rootMargin]);

  const hasValidSrc = Boolean(src && failedSrc !== src);

  if (!hasValidSrc) {
    return <>{fallback}</>;
  }

  return (
    <span ref={hostRef} className="block w-full h-full">
      {inView ? (
        <img
          src={src}
          alt={alt}
          width={width}
          height={height}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => {
            setFailedSrc(src || null);
            onError?.();
          }}
          className={className}
        />
      ) : null}
    </span>
  );
});
