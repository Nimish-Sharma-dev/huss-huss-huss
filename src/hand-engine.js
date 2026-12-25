import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { palmObservation } from './motion.js';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function createHandEngine() {
  // Module workers cannot use importScripts. MediaPipe provides a separate
  // ES module Wasm loader for this environment.
  const files = await FilesetResolver.forVisionTasks(WASM, typeof document === 'undefined');
  const options = {
    baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numHands: 2,
    minHandDetectionConfidence: .25, minHandPresenceConfidence: .25, minTrackingConfidence: .25,
  };
  // CPU is portable in workers and avoids competing with camera compositing.
  const detector = await HandLandmarker.createFromOptions(files, options);
  return {
    detect(image, timestamp, aspect) {
      const result = detector.detectForVideo(image, timestamp);
      return (result.landmarks ?? []).map((hand, i) => {
        const label = result.handedness?.[i]?.[0];
        // MediaPipe labels assume a mirrored input. The camera frames are
        // unmirrored; only the displayed video and overlay are mirrored.
        const side = label?.categoryName === 'Left' ? 'Right' : label?.categoryName === 'Right' ? 'Left' : label?.categoryName;
        return palmObservation(hand, label ? { ...label, categoryName: side } : null, aspect);
      }).filter(Boolean);
    },
    close() { detector.close(); },
  };
}
