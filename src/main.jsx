import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { associate, createStroke, createTracker, updateStroke, MOTION_DEFAULTS } from './motion.js';
import { startCameraTracker } from './camera-tracker.js';
import './style.css';

const COLORS = { left: '#72e6ff', right: '#c8ff63' };
const emptyHands = () => ({ left: null, right: null });
const emptyCounts = () => ({ left: 0, right: 0 });

function drawLines(canvas, result) {
  if (!canvas) return;
  if (canvas.width !== result.width || canvas.height !== result.height) {
    canvas.width = result.width; canvas.height = result.height;
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  for (const hand of result.hands) {
    const { wrist, palm } = hand.line;
    ctx.beginPath();
    ctx.moveTo(wrist.x * canvas.width, wrist.y * canvas.height);
    ctx.lineTo(palm.x * canvas.width, palm.y * canvas.height);
    ctx.strokeStyle = COLORS[hand.side];
    ctx.lineWidth = Math.max(5, canvas.height / 110);
    ctx.shadowColor = COLORS[hand.side];
    ctx.shadowBlur = 12;
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
}

function App() {
  const video = useRef(null), canvas = useRef(null), stream = useRef(null), stopTracker = useRef(null);
  const tracker = useRef(createTracker()), strokes = useRef({ left: createStroke(), right: createStroke() });
  const counts = useRef(emptyCounts()), deadline = useRef(0), running = useRef(false);
  const settings = useRef({ ...MOTION_DEFAULTS }), milestoneRef = useRef(10), nextMilestone = useRef(10);
  const lastUi = useRef(-Infinity), flashTimer = useRef(0), flashId = useRef(0);
  const frameRate = useRef({ time: null, average: 0 });
  const [team, setTeam] = useState(''), [camera, setCamera] = useState('off');
  const [playing, setPlaying] = useState(false), [remaining, setRemaining] = useState(60);
  const [totals, setTotals] = useState(emptyCounts), [milestone, setMilestone] = useState(10);
  const [burst, setBurst] = useState(0), [debug, setDebug] = useState(false);
  const [sensitivity, setSensitivity] = useState(MOTION_DEFAULTS.displacement);
  const [interval, setIntervalMs] = useState(MOTION_DEFAULTS.minIntervalMs);
  const [telemetry, setTelemetry] = useState({ hands: emptyHands(), mode: '', ms: 0 });
  const [error, setError] = useState('');
  const total = totals.left + totals.right;

  function stopCamera() {
    running.current = false; setPlaying(false);
    stopTracker.current?.(); stopTracker.current = null;
    stream.current?.getTracks().forEach(t => t.stop()); stream.current = null;
    if (video.current) video.current.srcObject = null;
    const ctx = canvas.current?.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.current.width, canvas.current.height);
    setCamera('off'); setTelemetry({ hands: emptyHands(), mode: '', ms: 0 });
  }

  function receive(result) {
    const rate = frameRate.current;
    if (rate.time !== null && result.time > rate.time) {
      const dt = result.time - rate.time;
      rate.average = rate.average ? rate.average * .8 + dt * .2 : dt;
    }
    rate.time = result.time;
    const hands = associate(tracker.current, result.observations, result.time, settings.current);
    drawLines(canvas.current, { ...result, hands });
    const info = emptyHands();
    let changed = false;
    for (const hand of hands) {
      const stroke = strokes.current[hand.side];
      if (running.current && performance.now() < deadline.current &&
          updateStroke(stroke, hand.point, result.time, settings.current)) {
        counts.current[hand.side] += 1; changed = true;
      }
      info[hand.side] = { confidence: hand.confidence, displacement: stroke.displacement,
        velocity: stroke.velocity, state: stroke.state };
    }
    if (changed) {
      setTotals({ ...counts.current });
      const sum = counts.current.left + counts.current.right;
      if (sum >= nextMilestone.current) {
        nextMilestone.current += milestoneRef.current;
        setBurst(++flashId.current);
        window.clearTimeout(flashTimer.current);
        flashTimer.current = window.setTimeout(() => setBurst(0), 1700);
        if ('speechSynthesis' in window) {
          window.speechSynthesis.cancel();
          const voice = new SpeechSynthesisUtterance('Huss! Huss! Huss!');
          voice.rate = 1.5; voice.pitch = .62; voice.volume = 1;
          window.speechSynthesis.speak(voice);
        }
      }
    }
    const now = performance.now();
    if (now - lastUi.current > 100) {
      lastUi.current = now;
      setTelemetry(old => ({ ...old, hands: info, ms: result.inferenceMs, fps: rate.average ? 1000 / rate.average : 0 }));
    }
  }

  async function enableCamera() {
    setError(''); setCamera('loading');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open this page on HTTPS or localhost to use the camera.');
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, max: 60 } }, audio: false,
      });
      video.current.srcObject = stream.current;
      await video.current.play();
      tracker.current = createTracker();
      frameRate.current = { time: null, average: 0 };
      stopTracker.current = await startCameraTracker(video.current, receive,
        mode => setTelemetry(old => ({ ...old, mode })),
        err => { setError('Tracking failed. ' + (err.message || 'Reload and try again.')); stopCamera(); });
      if (!stream.current) return;
      setCamera('on');
    } catch (err) {
      stopCamera();
      setError('Could not start the camera or tracking. ' + (err.message || 'Check camera access and internet connection.'));
    }
  }

  function startRound() {
    if (camera !== 'on') return;
    counts.current = emptyCounts(); setTotals(emptyCounts());
    strokes.current = { left: createStroke(), right: createStroke() };
    nextMilestone.current = milestoneRef.current;
    setBurst(0); window.clearTimeout(flashTimer.current);
    deadline.current = performance.now() + 60000;
    running.current = true; setPlaying(true); setRemaining(60);
    if ('speechSynthesis' in window) window.speechSynthesis.resume();
  }

  function endRound() { running.current = false; setPlaying(false); }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline.current - performance.now()) / 1000));
      setRemaining(left);
      if (!left) { running.current = false; setPlaying(false); }
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing]);
  useEffect(() => () => {
    stopTracker.current?.(); stream.current?.getTracks().forEach(t => t.stop());
    window.clearTimeout(flashTimer.current);
  }, []);

  const time = String(Math.floor(remaining / 60)).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0');
  return <main className="screen">
    <video className="camera-video" ref={video} playsInline muted />
    <canvas className="tracking-canvas" ref={canvas} />
    <div className="camera-shade" /><div className="grain" />
    <header className="hud-top">
      <a className="wordmark glass" href="#" aria-label="Huss home"><span className="logo-mark">h</span> huss<span className="wordmark-dot">.</span></a>
      <div className="timer-glass glass"><div className="timer-label">TIME LEFT</div><div className="timer">{time}</div><div className="timer-track"><span style={{ width: remaining / 60 * 100 + '%' }} /></div></div>
      <label className="team-glass glass"><span className="team-label">TEAM</span><input className="team-input" value={team} onChange={e => setTeam(e.target.value)} maxLength={24} placeholder="Name your crew" aria-label="Team name" /></label>
    </header>
    {camera !== 'on' && <div className="welcome-glass glass">
      <div className="welcome-kicker">THE ONE-MINUTE HAND CHALLENGE</div>
      <h1>Your hands.<br/><span>Your moment.</span></h1>
      <p>Move either hand back and forth. Each palm stroke counts as one HUS.</p>
      <button className="button button-primary" onClick={enableCamera} disabled={camera === 'loading'}>{camera === 'loading' ? 'Loading tracking…' : 'Enable camera'} ↗</button>
      <small>Your video stays on this device</small>
    </div>}
    {camera === 'on' && <>
      <div className="hand-panel glass">
        <div className="counter-label">TOTAL HUS</div><div className="counter">{String(total).padStart(2, '0')}</div>
        {['left', 'right'].map(side => <div className="hand-row" key={side}>
          <span style={{ color: COLORS[side] }}>●</span> {side} <strong>{totals[side]}</strong>
          <small>{telemetry.hands[side] ? 'seen' : 'off'}</small>
        </div>)}
      </div>
      <button className="debug-toggle glass" onClick={() => setDebug(!debug)} aria-expanded={debug}>Debug {debug ? '−' : '+'}</button>
      {debug && <aside className="debug-panel glass">
        <b>Tracking debug</b><div>{telemetry.mode} · {(telemetry.fps || 0).toFixed(1)} fps · {telemetry.ms.toFixed(0)} ms inference</div>
        {['left', 'right'].map(side => { const h = telemetry.hands[side]; return <div key={side}>
          <b style={{ color: COLORS[side] }}>{side}</b> {h ? '· ' + h.state + ' · ' + (h.confidence * 100).toFixed(0) + '% handedness · ' + h.displacement.toFixed(3) + ' disp · ' + h.velocity.toFixed(2) + ' units/s' : '· missing'}
        </div>; })}
        <label>Stroke threshold {sensitivity.toFixed(3)} <input type="range" min=".02" max=".12" step=".005" value={sensitivity} onChange={e => {
          const v = Number(e.target.value); setSensitivity(v); settings.current.displacement = v;
        }} /></label>
        <label>Min interval {interval} ms <input type="range" min="0" max="250" step="5" value={interval} onChange={e => {
          const v = Number(e.target.value); setIntervalMs(v); settings.current.minIntervalMs = v;
        }} /></label>
      </aside>}
    </>}
    {burst > 0 && <div className="milestone-burst" key={burst} role="status"><span>HUS! HUS! HUS!</span></div>}
    {error && <div className="error-glass glass" role="alert">{error}</div>}
    <footer className="hud-bottom">
      <div className="bottom-glass glass">
        <div className="status-row"><span className={'status-dot ' + (camera === 'on' ? 'active' : '')} />
          <span>{camera === 'on' ? (playing ? 'Tracking palm strokes' : 'Ready to start') : 'Enable your camera to get started'}</span>
          <span className="milestone">HUS AT <select value={milestone} disabled={playing} onChange={e => {
            const n = Number(e.target.value); setMilestone(n); milestoneRef.current = n;
          }}><option value={10}>10</option><option value={15}>15</option><option value={20}>20</option></select></span>
        </div>
        <div className="controls-row"><div className="bottom-tip"><strong>Move your palms.</strong> Each distinct stroke counts.</div>
          <div className="actions">
            {camera === 'on' && !playing && <button className="button button-quiet" onClick={stopCamera}>Camera off</button>}
            {playing ? <button className="button button-secondary" onClick={endRound}>End round</button> :
              <button className="button button-primary" disabled={camera !== 'on'} onClick={startRound}>{remaining === 0 ? 'Play again' : 'Start challenge'} ↗</button>}
          </div>
        </div>
      </div>
      <div className="bottom-note">MADE TO MOVE · 60 SECONDS ON THE CLOCK</div>
    </footer>
  </main>;
}

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
