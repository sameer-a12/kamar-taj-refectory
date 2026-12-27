import { useEffect, useRef, useState } from 'react';
import { BrowserQRCodeReader } from '@zxing/browser';
import { ApiError, apiRequest } from '../api.js';
import { createScanMemory } from '../scanRules.js';
import { formatIstTime } from '../time.js';

const CAMERA_CONSTRAINTS = { video: { facingMode: { ideal: 'environment' } } };
const RESULT_SHOW_MS = 4000;
const HISTORY_SIZE = 5;
const READY = { kind: 'ready' };
const CHECKING = { kind: 'checking' };
const UNSURE_TEXT = 'Not sure if it was saved. Take the phone away and scan again.';
const UNREADABLE_REPLY = 'The server sent a reply that could not be read';
const DIET_NAMES = { veg: 'Veg', non_veg: 'Non-veg' };
const HISTORY_LABELS = { green: 'Checked in', red: 'Not checked in', unsure: 'Not sure' };
const GREEN_BEEPS = [{ at: 0, freq: 880, length: 0.12 }];
const RED_BEEPS = [
  { at: 0, freq: 330, length: 0.1 },
  { at: 0.16, freq: 330, length: 0.1 },
];

function cameraErrorText(err) {
  if (err?.name === 'NotAllowedError') {
    return 'Camera access was denied';
  }
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') {
    return 'No camera was found';
  }
  return 'Could not start the camera';
}

function hasTouchScreen() {
  return window.matchMedia('(pointer: coarse)').matches;
}

function historyDetail(outcome) {
  if (outcome.kind === 'green') {
    return `${outcome.name}, ${outcome.diet}`;
  }
  return outcome.message;
}

export function ScannerPage() {
  const [cameraState, setCameraState] = useState('off');
  const [cameraError, setCameraError] = useState('');
  const [result, setResult] = useState(READY);
  const [history, setHistory] = useState([]);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const activeRef = useRef(true);
  const inFlightRef = useRef(false);
  const memoryRef = useRef(null);
  const controlsRef = useRef(null);
  const cameraRunRef = useRef(0);
  const resetTimerRef = useRef(null);
  const audioRef = useRef(null);
  const historyIdRef = useRef(0);
  const videoRef = useRef(null);
  const inputRef = useRef(null);

  if (memoryRef.current === null) {
    memoryRef.current = createScanMemory();
  }

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      cameraRunRef.current += 1;
      controlsRef.current?.stop();
      controlsRef.current = null;
      clearTimeout(resetTimerRef.current);
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio) {
        audio.close().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (!hasTouchScreen()) {
      inputRef.current?.focus();
    }
  }, []);

  function ensureAudio() {
    try {
      if (audioRef.current === null) {
        const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
        if (!AudioContextClass) {
          return;
        }
        audioRef.current = new AudioContextClass();
      }
      if (audioRef.current.state === 'suspended') {
        audioRef.current.resume().catch(() => {});
      }
    } catch {
      audioRef.current = null;
    }
  }

  function playSound(ok) {
    const audio = audioRef.current;
    if (audio === null) {
      return;
    }
    try {
      const start = audio.currentTime + 0.01;
      for (const beep of ok ? GREEN_BEEPS : RED_BEEPS) {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const beepStart = start + beep.at;
        const beepEnd = beepStart + beep.length;
        oscillator.type = 'sine';
        oscillator.frequency.value = beep.freq;
        gain.gain.setValueAtTime(0.2, beepStart);
        gain.gain.linearRampToValueAtTime(0, beepEnd);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(beepStart);
        oscillator.stop(beepEnd);
      }
    } catch {
      return;
    }
  }

  async function submit(text, fromCamera) {
    inFlightRef.current = true;
    setBusy(true);
    clearTimeout(resetTimerRef.current);
    setResult(CHECKING);
    let outcome;
    let memoryResult;
    try {
      const checkIn = await apiRequest('POST', '/api/check-ins', { token: text });
      if (checkIn !== null && typeof checkIn === 'object' && typeof checkIn.studentName === 'string') {
        outcome = {
          kind: 'green',
          name: checkIn.studentName,
          diet: DIET_NAMES[checkIn.dietaryPref] ?? checkIn.dietaryPref,
          time: formatIstTime(
            Number.isFinite(Date.parse(checkIn.checkedInAt)) ? checkIn.checkedInAt : Date.now(),
          ),
        };
        memoryResult = 'checked_in';
      } else {
        outcome = { kind: 'unsure', message: UNREADABLE_REPLY, time: formatIstTime(Date.now()) };
        memoryResult = 'error';
      }
    } catch (err) {
      if (err?.status === 401) {
        inFlightRef.current = false;
        return false;
      }
      if (err instanceof ApiError && err.status >= 400 && err.status <= 499) {
        outcome = { kind: 'red', message: err.message, time: formatIstTime(Date.now()) };
        memoryResult = err.reason ?? 'error';
      } else {
        outcome = {
          kind: 'unsure',
          message: err instanceof ApiError ? err.message : UNREADABLE_REPLY,
          time: formatIstTime(Date.now()),
        };
        memoryResult = 'error';
      }
    }
    inFlightRef.current = false;
    if (fromCamera) {
      memoryRef.current.remember(text, memoryResult, performance.now());
    }
    if (!activeRef.current) {
      return false;
    }
    historyIdRef.current += 1;
    const entry = {
      id: historyIdRef.current,
      kind: outcome.kind,
      time: outcome.time,
      label: HISTORY_LABELS[outcome.kind],
      detail: historyDetail(outcome),
    };
    setBusy(false);
    setResult(outcome);
    setHistory((current) => [entry, ...current].slice(0, HISTORY_SIZE));
    playSound(outcome.kind === 'green');
    resetTimerRef.current = setTimeout(() => {
      if (activeRef.current) {
        setResult(READY);
      }
    }, RESULT_SHOW_MS);
    return true;
  }

  function handleCameraRead(text) {
    if (!activeRef.current) {
      return;
    }
    if (memoryRef.current.check(text, performance.now(), inFlightRef.current) === 'send') {
      submit(text, true);
    }
  }

  async function startCamera() {
    ensureAudio();
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('The camera needs https or localhost');
      return;
    }
    cameraRunRef.current += 1;
    const run = cameraRunRef.current;
    setCameraState('starting');
    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromConstraints(
        CAMERA_CONSTRAINTS,
        videoRef.current,
        (read) => {
          if (read) {
            handleCameraRead(read.getText());
          }
        },
      );
      if (run !== cameraRunRef.current) {
        controls.stop();
        return;
      }
      controlsRef.current = controls;
      setCameraState('on');
    } catch (err) {
      if (run !== cameraRunRef.current) {
        return;
      }
      setCameraState('off');
      setCameraError(cameraErrorText(err));
    }
  }

  function stopCamera() {
    cameraRunRef.current += 1;
    controlsRef.current?.stop();
    controlsRef.current = null;
    setCameraState('off');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    ensureAudio();
    if (!hasTouchScreen()) {
      inputRef.current?.focus();
    }
    if (inFlightRef.current) {
      return;
    }
    const sent = code;
    const text = sent.trim();
    if (text === '') {
      return;
    }
    const finished = await submit(text, false);
    if (finished) {
      setCode((current) => (current === sent ? '' : current));
    }
  }

  return (
    <main className="page page-wide">
      <h1 className="page-title">Scanner</h1>
      <div className="scanner-layout">
        <div className="scanner-column">
          <section className="card scanner-camera" aria-labelledby="camera-heading">
            <h2 id="camera-heading" className="card-heading">
              Camera
            </h2>
            <video
              ref={videoRef}
              className="scanner-video"
              hidden={cameraState === 'off'}
              muted
              playsInline
            />
            {cameraState === 'starting' && <p className="quiet">Starting camera…</p>}
            {cameraError && (
              <p className="message error" role="alert">
                {cameraError}
              </p>
            )}
            {cameraState === 'off' ? (
              <button type="button" className="button-primary button-full" onClick={startCamera}>
                Start camera
              </button>
            ) : (
              <button type="button" className="button-secondary button-full" onClick={stopCamera}>
                Stop camera
              </button>
            )}
          </section>
          <section className="card scanner-type" aria-labelledby="type-heading">
            <h2 id="type-heading" className="card-heading">
              Type the code
            </h2>
            <form className="scanner-form" onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="scan-code">Code</label>
                <input
                  id="scan-code"
                  ref={inputRef}
                  type="text"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
              <button type="submit" className="button-primary button-full" disabled={busy}>
                Check in
              </button>
            </form>
          </section>
        </div>
        <div className="scanner-column">
          <section
            className={`scan-result scan-result-${result.kind}`}
            role="status"
            aria-live="polite"
          >
            {result.kind === 'ready' && <p className="scan-result-main">Ready. Show a QR code.</p>}
            {result.kind === 'checking' && <p className="scan-result-main">Checking…</p>}
            {result.kind === 'green' && (
              <>
                <p className="scan-result-title">Checked in</p>
                <p className="scan-result-main">
                  {result.name}, {result.diet}
                </p>
                <p className="scan-result-time">{result.time}</p>
              </>
            )}
            {result.kind === 'red' && (
              <>
                <p className="scan-result-title">Not checked in</p>
                <p className="scan-result-main">{result.message}</p>
              </>
            )}
            {result.kind === 'unsure' && (
              <>
                <p className="scan-result-main">{UNSURE_TEXT}</p>
                <p className="scan-result-time">{result.message}</p>
              </>
            )}
          </section>
          <section className="card scanner-history" aria-labelledby="history-heading">
            <h2 id="history-heading" className="card-heading">
              Last 5 scans
            </h2>
            {history.length === 0 ? (
              <p className="quiet history-empty">No scans yet.</p>
            ) : (
              <ul className="history-list">
                {history.map((entry) => (
                  <li key={entry.id} className="history-row">
                    <span className={`history-label history-${entry.kind}`}>{entry.label}</span>
                    <span className="history-time quiet">{entry.time}</span>
                    <span className="history-detail">{entry.detail}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
