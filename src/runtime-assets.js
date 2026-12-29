(function () {
  function imageKey(image) {
    return image?.currentSrc || image?.src || image;
  }

  function loadImage(src, options = {}) {
    if (!src) return null;
    const image = new Image();
    if (options.decoding !== false) image.decoding = "async";
    if (options.trackState !== false) image.dataset.loadState = "loading";
    image.onload = () => {
      if (options.trackState !== false) image.dataset.loadState = "loaded";
      if (typeof options.onLoad === "function") options.onLoad(image);
    };
    image.onerror = () => {
      if (options.trackState !== false) image.dataset.loadState = "failed";
      if (typeof options.onError === "function") options.onError(image);
    };
    image.src = src;
    return image;
  }

  function remember(cache, key, value, maxEntries = 0) {
    if (!cache) return value;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    const limit = Math.max(0, Math.floor(maxEntries || 0));
    while (limit && cache.size > limit) cache.delete(cache.keys().next().value);
    return value;
  }

  function getCachedImage(cache, src, options = {}) {
    if (!src) return null;
    if (cache.has(src)) return remember(cache, src, cache.get(src), options.maxEntries);
    const image = loadImage(src, options);
    return remember(cache, src, image, options.maxEntries);
  }

  function preloadEntries(entries, loadSrc) {
    const visit = (entry) => {
      if (!entry) return;
      if (typeof entry === "string") {
        loadSrc(entry);
        return;
      }
      Object.values(entry).forEach(visit);
    };
    Object.values(entries || {}).forEach(visit);
  }

  function ready(image) {
    return Boolean(image && image.complete && image.naturalWidth > 0);
  }

  function failed(image) {
    return Boolean(image && (image.dataset?.loadState === "failed" || (image.complete && image.naturalWidth <= 0)));
  }

  function fallbackMetrics(image) {
    return {
      x: 0,
      y: 0,
      w: Math.max(1, image?.naturalWidth || image?.width || 1),
      h: Math.max(1, image?.naturalHeight || image?.height || 1),
    };
  }

  function alphaMetrics(image, cache, options = {}) {
    const threshold = options.threshold ?? 8;
    const pad = options.pad ?? 2;
    const baseKey = imageKey(image);
    const cacheKey = threshold === 8 && pad === 2 ? baseKey : `${baseKey}:t=${threshold}:p=${pad}`;
    if (cache?.has(cacheKey)) return remember(cache, cacheKey, cache.get(cacheKey), options.maxEntries);
    const fallback = fallbackMetrics(image);
    if (!image?.complete || !image.naturalWidth || !image.naturalHeight) return fallback;

    // Shipped bounds are verified against asset hashes at build time. Unknown art retains the scanner.
    const path = String(baseKey).split(/[?#]/)[0].match(/(?:^|\/)assets\/.*$/)?.[0].replace(/^\//, "");
    const baked = window.FoodAnimalsSpriteMetrics?.[path];
    if (baked && threshold === 8 && pad === 2
      && baked.width === image.naturalWidth && baked.height === image.naturalHeight) {
      return remember(cache, cacheKey, { x: baked.x, y: baked.y, w: baked.w, h: baked.h }, options.maxEntries);
    }

    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const px = canvas.getContext("2d", { willReadFrequently: true });
      if (!px) return fallback;
      px.drawImage(image, 0, 0);
      const { data, width, height } = px.getImageData(0, 0, canvas.width, canvas.height);
      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      for (let yy = 0; yy < height; yy += 1) {
        for (let xx = 0; xx < width; xx += 1) {
          if (data[(yy * width + xx) * 4 + 3] <= threshold) continue;
          if (xx < minX) minX = xx;
          if (yy < minY) minY = yy;
          if (xx > maxX) maxX = xx;
          if (yy > maxY) maxY = yy;
        }
      }
      if (maxX < minX || maxY < minY) {
        remember(cache, cacheKey, fallback, options.maxEntries);
        return fallback;
      }
      const metrics = {
        x: Math.max(0, minX - pad),
        y: Math.max(0, minY - pad),
        w: Math.min(width, maxX + pad + 1) - Math.max(0, minX - pad),
        h: Math.min(height, maxY + pad + 1) - Math.max(0, minY - pad),
      };
      remember(cache, cacheKey, metrics, options.maxEntries);
      return metrics;
    } catch {
      remember(cache, cacheKey, fallback, options.maxEntries);
      return fallback;
    }
  }

  function outlinedImage(image, cache, options = {}) {
    if (!ready(image)) return null;
    const size = options.size || 192;
    const crop = options.crop;
    const key = `${imageKey(image)}:${size}:${crop ? JSON.stringify([crop.x, crop.y, crop.w, crop.h]) : "full"}`;
    if (cache.has(key)) return remember(cache, key, cache.get(key), options.maxEntries || 64);
    const pad = 10;
    const mask = document.createElement("canvas");
    mask.width = mask.height = size + pad * 2;
    const mx = mask.getContext("2d");
    if (!mx) return null;
    if (crop) mx.drawImage(image, crop.x, crop.y, crop.w, crop.h, pad, pad, size, size);
    else mx.drawImage(image, pad, pad, size, size);
    mx.globalCompositeOperation = "source-in";
    mx.fillStyle = "#e6f9f4";
    mx.fillRect(0, 0, mask.width, mask.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = mask.width;
    const ox = canvas.getContext("2d");
    if (!ox) return null;
    // Build an alpha silhouette once, not a per-frame blur or pixel readback.
    for (const distance of [7, 4]) {
      for (let step = 0; step < 8; step++) {
        const angle = step * Math.PI / 4;
        ox.drawImage(mask, Math.round(Math.cos(angle) * distance), Math.round(Math.sin(angle) * distance));
      }
      if (distance === 7) {
        ox.globalCompositeOperation = "source-in";
        ox.fillStyle = "#08151b";
        ox.fillRect(0, 0, canvas.width, canvas.height);
        ox.globalCompositeOperation = "source-over";
      }
    }
    canvas.addEventListener("contextlost", () => {
      if (cache.get(key)?.canvas === canvas) cache.delete(key);
    });
    return remember(cache, key, { canvas, size, pad }, options.maxEntries || 64);
  }

  window.FoodAnimalsRuntimeAssets = {
    outlinedImage,
    alphaMetrics,
    failed,
    fallbackMetrics,
    getCachedImage,
    imageKey,
    loadImage,
    preloadEntries,
    ready,
    remember,
  };
})();
