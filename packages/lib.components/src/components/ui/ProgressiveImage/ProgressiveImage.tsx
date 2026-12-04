import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as styles from './ProgressiveImage.css';

export type ProgressiveImageProps = {
  src: string;
  alt: string;
  /** Optional WebP variant URL. When provided, served via <picture> to browsers that support it. */
  webpSrc?: string;
  /** When true, image fetch starts immediately. When false, waits until element scrolls into view. */
  eager?: boolean;
  /** Margin around the viewport used by IntersectionObserver. Defaults to '200px'. */
  rootMargin?: string;
  className?: string;
  draggable?: boolean;
  /** Renders behind the image while loading or on failure. */
  placeholder?: React.ReactNode;
  /** Renders in place of the placeholder when the image fails to load. */
  errorFallback?: React.ReactNode;
  onLoad?: () => void;
  onError?: () => void;
};

const isIntersectionObserverSupported = () =>
  typeof window !== 'undefined' && typeof window.IntersectionObserver !== 'undefined';

export const ProgressiveImage: React.FC<ProgressiveImageProps> = ({
  src,
  alt,
  webpSrc,
  eager = false,
  rootMargin = '200px',
  className,
  draggable = false,
  placeholder,
  errorFallback,
  onLoad,
  onError,
}) => {
  const [shouldLoad, setShouldLoad] = useState<boolean>(
    eager || !isIntersectionObserverSupported()
  );
  // Track which src loaded or failed rather than a boolean: a boolean has to be
  // reset in an effect, and that reset wipes a load that already happened when
  // `eager` flips or when a cached image fires `load` before the effect runs.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const loaded = loadedSrc === src;
  const errored = erroredSrc === src;

  useEffect(() => {
    if (eager) {
      setShouldLoad(true);
    }
  }, [eager]);

  useEffect(() => {
    if (shouldLoad || !wrapperRef.current) {
      return;
    }

    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (entry?.isIntersecting) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );

    observer.observe(wrapperRef.current);
    return () => observer.disconnect();
  }, [shouldLoad, rootMargin]);

  const handleLoad = useCallback(() => {
    setLoadedSrc(src);
    setErroredSrc(null);
    onLoad?.();
  }, [onLoad, src]);

  const handleError = useCallback(() => {
    setLoadedSrc(null);
    setErroredSrc(src);
    onError?.();
  }, [onError, src]);

  // A cached image can finish before React attaches onLoad, so `load` never
  // reaches us. Check the element itself once it is in the DOM.
  useEffect(() => {
    const img = imgRef.current;
    if (!shouldLoad || !img || loadedSrc === src) {
      return;
    }
    if (img.complete && img.naturalWidth > 0) {
      handleLoad();
    }
  }, [shouldLoad, src, loadedSrc, handleLoad]);

  const showPlaceholder = !loaded && !errored;
  const showErrorFallback = errored;

  return (
    <div ref={wrapperRef} className={`${styles.wrapper}${className ? ` ${className}` : ''}`}>
      {shouldLoad &&
        (webpSrc ? (
          <picture>
            <source type='image/webp' srcSet={webpSrc} />
            <img
              ref={imgRef}
              src={src}
              alt={alt}
              draggable={draggable}
              loading={eager ? 'eager' : 'lazy'}
              decoding='async'
              onLoad={handleLoad}
              onError={handleError}
              className={styles.image({ visible: loaded && !errored })}
            />
          </picture>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={alt}
            draggable={draggable}
            loading={eager ? 'eager' : 'lazy'}
            decoding='async'
            onLoad={handleLoad}
            onError={handleError}
            className={styles.image({ visible: loaded && !errored })}
          />
        ))}

      {showPlaceholder && placeholder !== undefined && (
        <div className={styles.placeholderLayer} aria-hidden='true'>
          {placeholder}
        </div>
      )}

      {showErrorFallback && errorFallback !== undefined && (
        <div className={styles.placeholderLayer}>{errorFallback}</div>
      )}
    </div>
  );
};
