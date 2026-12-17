import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FilesetResolver, HandLandmarker, PoseLandmarker, DrawingUtils } from '@mediapipe/tasks-vision';
import './style.css';

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const freshTrack = () => ({ phase: 'up', anchorX: null, anchorY: null, bottomDistance: 0, smoothX: null, smoothY: null, lastSeen: 0 });
const freshMotion = () => ({ tracks: {}, lastRepAt: 0 });

function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const detectorRef = useRef(null);
  const poseRef = useRef(null);
  const streamRef = useRef(null);
  const frameRef = useRef(0);
  const motionRef = useRef(freshMotion());
  const runningRef = useRef(false);
  const repsRef = useRef(0);
  const thresholdRef = useRef(10);
  const statusRef = useRef('');
  const audioReadyRef = useRef(false);
  const [team, setTeam] = useState('');
  const [camera, setCamera] = useState('off');
  const [running, setRunning] = useState(false);
  const [remaining, setRemaining] = useState(60);
  const [reps, setReps] = useState(0);
  const [threshold, setThreshold] = useState(10);
  const [flash, setFlash] = useState(false);
  const [message, setMessage] = useState('Enable your camera to get started');
  const [error, setError] = useState('');

  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => { thresholdRef.current = threshold; }, [threshold]);

  const updateStatus = (next) => {
    if (statusRef.current !== next) {
      statusRef.current = next;
      setMessage(next);
    }
  };

  const detectLoop = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const detector = detectorRef.current;
    if (!video || !canvas || !detector || video.readyState < 2) {
      frameRef.current = requestAnimationFrame(detectLoop);
      return;
    }
    const ctx = canvas.getContext('2d');
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      frameRef.current = requestAnimationFrame(detectLoop);
      return;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const now = performance.now();
    const result = detector.detectForVideo(video, now);
    ctx.clearRect(0, 0, width, height);
    const hands = result.landmarks ?? [];
    const points = [];
    const seenSides = new Set();
    if (hands.length) {
      const drawing = new DrawingUtils(ctx);
      hands.forEach((landmarks, index) => {
        drawing.drawConnectors(landmarks, HandLandmarker.HAND_CONNECTIONS, { color: '#baff5c', lineWidth: Math.max(3, width / 420) });
        drawing.drawLandmarks(landmarks, { color: '#ffffff', fillColor: '#baff5c', radius: Math.max(3, width / 520) });
        const handSide = result.handednesses?.[index]?.[0]?.categoryName?.toLowerCase();
        // MediaPipe handedness is from the subject's perspective; use the same stable
        // side keys as the pose wrists so a temporary detector switch keeps its history.
        const side = handSide === 'left' ? 'left' : handSide === 'right' ? 'right' : `unknown-${index}`;
        const wrist = landmarks[0];
        points.push({ id: side.startsWith('unknown') ? `hand-${side}` : `arm-${side}`, point: { x: wrist.x, y: wrist.y }, source: 'hand' });
        if (!side.startsWith('unknown')) seenSides.add(side);
      });
    }
    if (poseRef.current && seenSides.size < 2) {
      // Keep pose wrists available for sides whose detailed hand landmarks disappear.
      const poseResult = poseRef.current.detectForVideo(video, now);
      const pose = poseResult.landmarks?.[0];
      const wrists = pose ? [{ id: 'arm-left', point: pose[15] }, { id: 'arm-right', point: pose[16] }]
        .filter(({ id, point }) => point && !seenSides.has(id.slice(4)) && (point.visibility ?? point.presence ?? 1) > 0.12) : [];
      wrists.forEach(({ id, point }) => {
        points.push({ id, point, source: 'arm' });
        const px = point.x * width;
        const py = point.y * height;
        ctx.beginPath(); ctx.arc(px, py, Math.max(8, width / 100), 0, Math.PI * 2);
        ctx.fillStyle = '#baff5c'; ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.stroke();
      });
    }
    if (points.length) {
      const motion = motionRef.current;
      motion.tracks ??= {};
      let repsChanged = false;
      for (const { id, point, source } of points) {
        const track = motion.tracks[id] ?? (motion.tracks[id] = freshTrack());
        if (track.lastSeen && now - track.lastSeen > 1600) Object.assign(track, freshTrack());
        track.lastSeen = now;
      if (runningRef.current) {
        const smoothX = track.smoothX === null ? point.x : track.smoothX * 0.48 + point.x * 0.52;
        const y = track.smoothY === null ? point.y : track.smoothY * 0.48 + point.y * 0.52;
        track.smoothX = smoothX;
        track.smoothY = y;
        if (track.anchorX === null) {
          track.anchorX = smoothX;
          track.anchorY = y;
        }
        // Accept a clear reach or push in any direction, measured in camera pixels.
        const scale = Math.min(width, height);
        const distance = Math.hypot((smoothX - track.anchorX) * width, (y - track.anchorY) * height) / scale;
        // Count as soon as the wrist makes a small outward movement. Keep the
        // track latched until it returns near its baseline so slow motion counts once.
        if (track.phase === 'up' && distance > 0.014) {
          track.phase = 'down';
          track.bottomDistance = distance;
          if (now - motion.lastRepAt > 350) {
            motion.lastRepAt = now;
            repsChanged = true;
          }
        } else if (track.phase === 'down') {
          track.bottomDistance = Math.max(track.bottomDistance, distance);
          if (distance < 0.01) {
            track.phase = 'up';
            track.anchorX = smoothX;
            track.anchorY = y;
            track.bottomDistance = 0;
          }
        }
      }
      }
      if (repsChanged) {
        repsRef.current += 1;
        setReps(repsRef.current);
        const goal = thresholdRef.current;
        if (repsRef.current >= goal && repsRef.current % goal === 0) {
          setFlash(true);
          window.setTimeout(() => setFlash(false), 1700);
          if ('speechSynthesis' in window && audioReadyRef.current) {
            window.speechSynthesis.cancel();
            const shout = new SpeechSynthesisUtterance('Huss! Huss!');
            shout.rate = 1.5;
            shout.pitch = 0.62;
            shout.volume = 1;
            window.speechSynthesis.speak(shout);
          }
        }
      }
      if (runningRef.current) updateStatus(points.some((item) => item.source === 'arm') ? 'Following your arm · keep it in view' : points.length > 1 ? 'Tracking movement · both hands visible' : 'Tracking movement');
      else updateStatus(points.some((item) => item.source === 'arm') ? 'Arm found · start when ready' : points.length > 1 ? 'Hands found · start when ready' : 'Hand found · start when ready');
    } else {
      updateStatus(runningRef.current ? 'Searching · keep a hand or forearm in view' : 'Show a hand or forearm to the camera');
    }
    frameRef.current = requestAnimationFrame(detectLoop);
  }, []);

  useEffect(() => {
    if (camera === 'on') frameRef.current = requestAnimationFrame(detectLoop);
    return () => cancelAnimationFrame(frameRef.current);
  }, [camera, detectLoop]);

  useEffect(() => {
    if (!running) return undefined;
    const id = window.setInterval(() => setRemaining((value) => {
      if (value <= 1) {
        runningRef.current = false;
        setRunning(false);
        updateStatus('Time is up · challenge complete');
        return 0;
      }
      return value - 1;
    }), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    detectorRef.current?.close();
    poseRef.current?.close();
  }, []);

  async function enableCamera() {
    audioReadyRef.current = true;
    setError('');
    setCamera('loading');
    updateStatus('Warming up the camera…');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        const unsupported = new Error('Open this page in desktop Chrome or Edge. This preview does not provide camera access.');
        unsupported.code = 'CAMERA_API_UNAVAILABLE';
        throw unsupported;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } }, audio: false,
      });
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      updateStatus('Loading hand tracking…');
      const vision = await FilesetResolver.forVisionTasks(WASM);
      const options = {
        baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.2, minHandPresenceConfidence: 0.2, minTrackingConfidence: 0.2,
      };
      try {
        detectorRef.current = await HandLandmarker.createFromOptions(vision, {
          ...options, baseOptions: { ...options.baseOptions, delegate: 'GPU' },
        });
      } catch {
        detectorRef.current = await HandLandmarker.createFromOptions(vision, options);
      }
      try {
        poseRef.current = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1,
          minPoseDetectionConfidence: 0.35, minPosePresenceConfidence: 0.3, minTrackingConfidence: 0.3,
        });
      } catch {
        try {
          poseRef.current = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: POSE_MODEL }, runningMode: 'VIDEO', numPoses: 1,
            minPoseDetectionConfidence: 0.35, minPosePresenceConfidence: 0.3, minTrackingConfidence: 0.3,
          });
        } catch { poseRef.current = null; }
      }
      motionRef.current = freshMotion();
      setCamera('on');
      updateStatus('Show one or both hands to the camera');
    } catch (e) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCamera('off');
      updateStatus('Camera unavailable');
      const detail = e.code === 'CAMERA_API_UNAVAILABLE'
        ? e.message
        : e.name === 'NotAllowedError'
          ? 'Allow camera access in your browser settings, then try again.'
          : e.name === 'NotFoundError'
            ? 'No camera was found. Connect a camera and try again.'
            : e.name === 'NetworkError' || e.name === 'TypeError'
              ? 'Hand tracking files could not load. Check your internet connection and reload.'
              : `${e.message || 'Check camera access and your internet connection, then reload.'}`;
      setError(`Couldn’t start the camera. ${detail}`);
    }
  }

  function startChallenge() {
    if (camera !== 'on') return;
    audioReadyRef.current = true;
    if ('speechSynthesis' in window) window.speechSynthesis.resume();
    repsRef.current = 0;
    setReps(0);
    setRemaining(60);
    motionRef.current = freshMotion();
    runningRef.current = true;
    setRunning(true);
    updateStatus('Go! Move down, then return to your starting height.');
  }

  function endChallenge() {
    runningRef.current = false;
    setRunning(false);
    updateStatus('Round ended · ready for another?');
  }

  function stopCamera() {
    runningRef.current = false;
    setRunning(false);
    cancelAnimationFrame(frameRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera('off');
    updateStatus('Enable your camera to get started');
  }

  const time = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const progress = remaining / 60 * 100;

  return <main className="screen">
    <video className="camera-video" ref={videoRef} playsInline muted />
    <canvas className="tracking-canvas" ref={canvasRef} />
    <div className="camera-shade" />
    <div className="grain" />

    <header className="hud-top">
      <a className="wordmark glass" href="#" aria-label="Huss home"><span className="logo-mark">h</span> huss<span className="wordmark-dot">.</span></a>
      <div className="timer-glass glass"><div className="timer-label">TIME LEFT</div><div className={`timer ${remaining <= 10 && running ? 'urgent' : ''}`}>{time}</div><div className="timer-track"><span style={{ width: `${progress}%` }} /></div></div>
      <label className="team-glass glass"><span className="team-label">TEAM</span><input className="team-input" value={team} onChange={(e) => setTeam(e.target.value)} maxLength={24} placeholder="Name your crew" aria-label="Team name" /></label>
    </header>

    {camera !== 'on' && <div className="welcome-glass glass"><div className="welcome-icon"><svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="12" width="26" height="24" rx="5"/><path d="m31 20 12-7v22l-12-7"/></svg></div><div className="welcome-kicker">THE ONE-MINUTE HAND CHALLENGE</div><h1>Your hands.<br/><span>Your moment.</span></h1><p>Reach your hand out, return to the start, and keep the rhythm for one minute.</p><button className="button button-primary" onClick={enableCamera} disabled={camera === 'loading'}>{camera === 'loading' ? 'Warming up…' : 'Enable camera'} <span>↗</span></button><small>Your video stays on this device</small></div>}

    <section className={`center-stage ${camera !== 'on' ? 'center-stage-hidden' : ''}`} aria-label="Live challenge">
      <div className="counter-glass glass"><div className="counter-label">PUSHES</div><div className="counter" key={Math.floor(reps / 5)}>{String(reps).padStart(2, '0')}</div><div className="counter-caption">{team.trim() ? `${team.trim()} is hussing` : 'keep your rhythm'}</div></div>
    </section>
    {flash && <div className="hos-flash" key={reps} aria-live="assertive">HUS!</div>}

    {camera === 'on' && <div className="live-pill glass"><i/> CAMERA LIVE</div>}
    {error && <div className="error-glass glass" role="alert">{error}</div>}

    <footer className="hud-bottom">
      <div className="bottom-glass glass">
        <div className="status-row"><span className={`status-dot ${camera === 'on' ? 'active' : ''}`}/><span>{message}</span><span className="milestone">HOS AT <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} disabled={running}><option value={10}>10</option><option value={15}>15</option></select></span></div>
        <div className="controls-row">
          <div className="bottom-tip"><strong>One smooth rhythm.</strong> Reach out, then return to start.</div>
          <div className="actions">
            {camera === 'on' && !running && <button className="button button-quiet" onClick={stopCamera}>Camera off</button>}
            {running ? <button className="button button-secondary" onClick={endChallenge}>End round</button> : <button className="button button-primary" onClick={startChallenge} disabled={camera !== 'on'}>{remaining === 0 ? 'Play again' : 'Start challenge'} <span>↗</span></button>}
          </div>
        </div>
      </div>
      <div className="bottom-note">MADE TO MOVE <span>·</span> 60 SECONDS ON THE CLOCK</div>
    </footer>
  </main>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
