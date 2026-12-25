// Only one inference may be in flight. When busy, skip old frames instead of
// building a queue that would make the overlay lag behind the camera.
export async function startCameraTracker(video, onResult, onMode, onError) {
  let closed = false, busy = false, worker = null, engine = null, callback = 0;
  let fallbackPromise = null, watchdog = 0;
  let lastVideoTime = -1;
  const nativeFrames = typeof video.requestVideoFrameCallback === 'function';
  const stop = () => {
    closed = true;
    clearTimeout(watchdog);
    if (nativeFrames) video.cancelVideoFrameCallback(callback);
    else cancelAnimationFrame(callback);
    worker?.terminate();
    engine?.close();
  };
  const fallback = () => {
    if (fallbackPromise) return fallbackPromise;
    clearTimeout(watchdog);
    worker?.terminate();
    worker = null;
    if (closed || engine) return;
    fallbackPromise = (async () => {
      try {
        const { createHandEngine } = await import('./hand-engine.js');
        const loaded = await createHandEngine();
        if (closed) { loaded.close(); return; }
        engine = loaded;
        busy = false;
        onMode('Main thread fallback');
      } catch (error) { if (!closed) onError(error); }
    })();
    return fallbackPromise;
  };
  try {
    worker = new Worker(new URL('./hand-worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Worker initialization timed out')), 30000);
      worker.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(timeout); resolve(); }
        else if (data.type === 'error') { clearTimeout(timeout); reject(new Error(data.message)); }
      };
      worker.onerror = (event) => { clearTimeout(timeout); reject(new Error(event.message)); };
      worker.postMessage({ type: 'init' });
    });
    if (closed) { stop(); return stop; }
    onMode('Worker');
    worker.onmessage = ({ data }) => {
      clearTimeout(watchdog);
      busy = false;
      if (closed) return;
      if (data.type === 'result') onResult(data);
      else if (data.type === 'error') { busy = true; void fallback(); }
    };
    worker.onerror = () => { busy = true; void fallback(); };
  } catch {
    busy = true;
    await fallback();
    if (!engine) { stop(); return stop; }
  }
  const schedule = () => {
    if (!closed) callback = nativeFrames
      ? video.requestVideoFrameCallback(frame)
      : requestAnimationFrame(frame);
  };
  const frame = (now, metadata) => {
    schedule();
    const mediaTime = nativeFrames ? metadata.mediaTime : video.currentTime;
    if (closed || busy || video.readyState < 2 || mediaTime === lastVideoTime) return;
    lastVideoTime = mediaTime;
    const width = video.videoWidth, height = video.videoHeight;
    if (!width || !height) return;
    const time = mediaTime * 1000;
    const timestamp = performance.now();
    busy = true;
    if (worker) {
      createImageBitmap(video).then(bitmap => {
        if (closed || !worker) { bitmap.close(); busy = false; return; }
        worker.postMessage({ type: 'frame', bitmap, timestamp, time, width, height,
          aspect: width / height }, [bitmap]);
        watchdog = setTimeout(() => { busy = true; void fallback(); }, 4000);
      }).catch(() => { busy = true; void fallback(); });
    } else if (engine) {
      try {
        const start = performance.now();
        const observations = engine.detect(video, timestamp, width / height);
        onResult({ observations, time, width, height, inferenceMs: performance.now() - start });
      } catch (error) { onError(error); stop(); }
      finally { busy = false; }
    } else busy = false;
  };
  schedule();
  return stop;
}
