import VisualLayer from './VisualLayer';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  SlidersHorizontal,
  RotateCcw,
  Info,
  X,
  Camera,
  Sparkles,
} from 'lucide-react';

type Story = {
  title: string;
  fragments: string[];
};

type Screen = 'setup' | 'loading' | 'active' | 'complete';
type VisualMode = 'silhouette' | 'generative';

const THEMES = [
  'A garden that remembers everyone who has ever touched it',
  'A city slowly being reclaimed by the sea',
  'A message sent backward through time',
  'The secret life of an abandoned machine',
  'A forest dreaming about the stars',
];

// Motion tuning: changed-pixel ratio required to reveal one fragment.
// Lower this if movement is missed; raise it if tiny movements trigger the story.
const DEFAULT_MOTION_THRESHOLD = 0.055;
const MOTION_METER_MAX = 0.20;
const PIXEL_DELTA = 24;
const QUIET_REARM_MS = 700;
const COOLDOWN_MS = 1_100;
const CALIBRATION_MS = 2_200;
const DEFAULT_IDLE_RESET_SECONDS = 60;
const COMPLETE_RESET_MS = 45_000;
const SAMPLE_WIDTH = 96;
const SAMPLE_HEIGHT = 54;
const SAMPLE_INTERVAL_MS = 100;

function getMotionScore(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  previous: Uint8Array | null,
): { score: number; current: Uint8Array } {
  context.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  const pixels = context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
  const current = new Uint8Array(SAMPLE_WIDTH * SAMPLE_HEIGHT);
  let changed = 0;

  for (let pixel = 0, rgba = 0; pixel < current.length; pixel += 1, rgba += 4) {
    const gray = Math.round(
      pixels[rgba] * 0.299 + pixels[rgba + 1] * 0.587 + pixels[rgba + 2] * 0.114,
    );
    current[pixel] = gray;
    if (previous && Math.abs(gray - previous[pixel]) >= PIXEL_DELTA) {
      changed += 1;
    }
  }

  return { score: previous ? changed / current.length : 0, current };
}

export default function App() {
  const [selectedTheme, setSelectedTheme] = useState(THEMES[0]);
  const [customTheme, setCustomTheme] = useState('');
  const [screen, setScreen] = useState<Screen>('setup');
  const [story, setStory] = useState<Story | null>(null);
  const [revealedCount, setRevealedCount] = useState(0);
  const [motionScore, setMotionScore] = useState(0);
  const [motionThreshold, setMotionThreshold] = useState(DEFAULT_MOTION_THRESHOLD);
  const [idleResetSeconds, setIdleResetSeconds] = useState(DEFAULT_IDLE_RESET_SECONDS);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [secondsToReset, setSecondsToReset] = useState<number | null>(null);

  // Interface controls
  const [isControlPanelOpen, setIsControlPanelOpen] = useState(false);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [visualMode, setVisualMode] = useState<VisualMode>('generative');

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fragmentsRef = useRef<string[]>([]);
  const revealedRef = useRef(0);
  const motionThresholdRef = useRef(DEFAULT_MOTION_THRESHOLD);
  const idleResetMsRef = useRef(DEFAULT_IDLE_RESET_SECONDS * 1000);
  const lastActivityRef = useRef(Date.now());
  const completeAtRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const resetExperience = useCallback(() => {
    stopCamera();
    fragmentsRef.current = [];
    revealedRef.current = 0;
    completeAtRef.current = null;
    setStory(null);
    setRevealedCount(0);
    setMotionScore(0);
    setStatusMessage('');
    setErrorMessage('');
    setSecondsToReset(null);
    setScreen('setup');
    setIsControlPanelOpen(false);
    setIsInfoOpen(false);
  }, [stopCamera]);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startExperience = async () => {
    setErrorMessage('');
    setScreen('loading');
    const theme = (customTheme.trim() || selectedTheme).slice(0, 180);
    let stream: MediaStream | null = null;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser cannot access a webcam. Open the experience in a modern browser over HTTPS.');
      }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) throw new Error('The camera view could not be initialized.');
      video.srcObject = stream;
      await video.play();

      const response = await fetch('/api/story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme }),
      });

      const payload = (await response.json()) as Story | { error?: string };
      if (!response.ok) {
        throw new Error('error' in payload && payload.error ? payload.error : 'The story could not be created.');
      }

      const nextStory = payload as Story;
      if (!nextStory.title || !Array.isArray(nextStory.fragments) || nextStory.fragments.length !== 10) {
        throw new Error('The story service returned an incomplete story. Please try again.');
      }

      fragmentsRef.current = nextStory.fragments;
      revealedRef.current = 0;
      lastActivityRef.current = Date.now();
      completeAtRef.current = null;
      setStory(nextStory);
      setRevealedCount(0);
      setStatusMessage('Let the camera settle. Then move to release the first line.');
      setScreen('active');
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setScreen('setup');
      setErrorMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    }
  };

  // Sample a tiny grayscale image locally. No camera frames are sent to the server.
  useEffect(() => {
    if (screen !== 'active' || !streamRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { willReadFrequently: true });
    if (!video || !canvas || !context) return;

    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;

    let previous: Uint8Array | null = null;
    let animationFrame = 0;
    let lastSampleAt = 0;
    let quietSince: number | null = null;
    let armed = true;
    let lastTriggerAt = 0;
    const calibrationEndsAt = performance.now() + CALIBRATION_MS;

    const sample = (now: number) => {
      animationFrame = requestAnimationFrame(sample);
      if (now - lastSampleAt < SAMPLE_INTERVAL_MS || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      lastSampleAt = now;

      try {
        const result = getMotionScore(context, video, previous);
        previous = result.current;
        setMotionScore(result.score);

        if (now < calibrationEndsAt) return;

        if (result.score < motionThresholdRef.current * 0.35) {
          if (quietSince === null) quietSince = now;
          if (now - quietSince >= QUIET_REARM_MS) armed = true;
          return;
        }

        quietSince = null;
        if (
          result.score >= motionThresholdRef.current &&
          armed &&
          now - lastTriggerAt >= COOLDOWN_MS)
        {
          armed = false;
          lastTriggerAt = now;
          const nextIndex = revealedRef.current + 1;
          if (nextIndex <= fragmentsRef.current.length) {
            revealedRef.current = nextIndex;
            setRevealedCount(nextIndex);
            lastActivityRef.current = Date.now();
            setStatusMessage('A movement. A new line.');
          }
        }
      } catch {
        // Camera frames can occasionally be unavailable while the browser is switching devices.
      }
    };

    animationFrame = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(animationFrame);
  }, [screen]);

  useEffect(() => {
    if (screen !== 'active' || !story || revealedCount < story.fragments.length) return;
    completeAtRef.current = Date.now();
    setStatusMessage('The story is complete. It will begin again shortly.');
    setScreen('complete');
  }, [revealedCount, screen, story]);

  // Kiosk reset
  useEffect(() => {
    if (screen !== 'active' && screen !== 'complete') return;

    const interval = window.setInterval(() => {
      const now = Date.now();
      const remaining = screen === 'complete'
        ? Math.max(0, COMPLETE_RESET_MS - (now - (completeAtRef.current ?? now)))
        : Math.max(0, idleResetMsRef.current - (now - lastActivityRef.current));
      setSecondsToReset(Math.ceil(remaining / 1_000));
      if (remaining <= 0) resetExperience();
    }, 1_000);

    return () => window.clearInterval(interval);
  }, [resetExperience, screen]);

  const progress = story ? Math.min(100, (revealedCount / story.fragments.length) * 100) : 0;
  const motionPercent = Math.min(100, (motionScore / MOTION_METER_MAX) * 100);

  return (
    <main className="app-shell">
      <video ref={videoRef} className="camera-source" muted playsInline aria-hidden="true" />
      <canvas ref={canvasRef} className="analysis-canvas" aria-hidden="true" />

      <header className="topbar">
        <div className="wordmark">
          <span className="wordmark-mark" />
          MovementStory
        </div>

        <div className="topbar-actions">

          <button
            type="button"
            className="icon-button"
            aria-label="Toggle control panel"
            aria-expanded={isControlPanelOpen}
            aria-controls="control-panel"
            title="Controls"
            onClick={() => {
              setIsControlPanelOpen((open) => !open);
              setIsInfoOpen(false);
            }}
          >
            <SlidersHorizontal size={19} />
          </button>

          <button
            type="button"
            className="icon-button"
            aria-label="Reset experience"
            title="Reset"
            onClick={resetExperience}
          >
            <RotateCcw size={19} />
          </button>

          <button
            type="button"
            className="icon-button"
            aria-label="Project information"
            title="About"
            onClick={() => {
              setIsInfoOpen((open) => !open);
              setIsControlPanelOpen(false);
            }}
          >
            <Info size={19} />
          </button>

        </div>
      </header>

      {isControlPanelOpen && (
        <>
          <button
            type="button"
            className="panel-backdrop"
            aria-label="Close control panel"
            onClick={() => setIsControlPanelOpen(false)}
          />

          <aside
            id="control-panel"
            className="control-panel"
            aria-label="Experience controls"
          >

            <div className="panel-heading">
              <div>
                <div className="eyebrow">CONFIGURATION</div>
                <h2>Controls</h2>
              </div>

              <button
                type="button"
                className="icon-button"
                aria-label="Close controls"
                onClick={() => setIsControlPanelOpen(false)}
              >
                <X size={19} />
              </button>
            </div>

            <div className="panel-section">

              <div className="eyebrow">01 / STORY</div>

              <div className="theme-panel">

                <label className="field-label" htmlFor="theme-select">
                  CHOOSE A THEME
                </label>

                <select
                  id="theme-select"
                  value={selectedTheme}
                  onChange={(event) => setSelectedTheme(event.target.value)}
                >
                  {THEMES.map((theme) => (
                    <option key={theme} value={theme}>
                      {theme}
                    </option>
                  ))}
                </select>

                <div className="or-divider">
                  <span />
                  OR WRITE YOUR OWN
                  <span />
                </div>

                <textarea
                  value={customTheme}
                  onChange={(event) =>
                    setCustomTheme(event.target.value.slice(0, 180))
                  }
                  maxLength={180}
                  placeholder="A lighthouse that collects lost dreams..."
                  rows={3}
                />

                <div className="field-footnote">
                  <span>KEEP IT OPEN-ENDED</span>
                  <span>{customTheme.length}/180</span>
                </div>

              </div>

              <p className="panel-note">
                Your selected theme will be used when the next story begins.
              </p>

            </div>

            <div className="panel-section">
              <div className="eyebrow">02 / MOVEMENT</div>

              <div className="motion-control">

                <div className="motion-control-heading">
                  <label htmlFor="motion-threshold">
                    MOTION THRESHOLD
                  </label>

                  <output htmlFor="motion-threshold">
                    {(motionThreshold * 100).toFixed(1)}%
                  </output>
                </div>

                <input
                  id="motion-threshold"
                  className="motion-threshold-slider"
                  type="range"
                  min="1"
                  max="15"
                  step="0.5"
                  value={motionThreshold * 100}
                  onChange={(event) => {
                    const nextThreshold =
                      Number(event.target.value) / 100;

                    motionThresholdRef.current = nextThreshold;
                    setMotionThreshold(nextThreshold);
                  }}
                  aria-label="Motion detection threshold"
                />

                <div className="range-scale">
                  <span>MORE SENSITIVE</span>
                  <span>LESS SENSITIVE</span>
                </div>

                <div className="motion-live">

                  <div className="motion-live-heading">
                    <span>LIVE MOTION</span>

                    <strong>
                      {screen === 'active'
                        ? `${(motionScore * 100).toFixed(1)}%`
                        : 'STANDBY'}
                    </strong>
                  </div>

                  {screen === 'active' ? (
                    <div
                      className="motion-live-track"
                      role="meter"
                      aria-label="Current motion level"
                      aria-valuemin={0}
                      aria-valuemax={20}
                      aria-valuenow={Math.min(
                        20,
                        Number((motionScore * 100).toFixed(1))
                      )}
                    >
                      <span
                        style={{
                          width: `${Math.min(
                            100,
                            (motionScore / MOTION_METER_MAX) * 100
                          )}%`
                        }}
                      />

                      <i
                        className="motion-threshold-marker"
                        style={{
                          left: `${Math.min(
                            100,
                            (motionThreshold / MOTION_METER_MAX) * 100
                          )}%`
                        }}
                      />
                    </div>
                  ) : (
                    <p className="panel-note">
                      Live motion readings appear once a story is active.
                    </p>
                  )}

                  <p className="motion-live-note">
                    The marker indicates the movement required
                    to reveal the next fragment.
                  </p>

                </div>

              </div>
              <div className="idle-timeout-control">

                <div className="motion-control-heading">

                  <label htmlFor="idle-timeout">
                    KIOSK IDLE RESET
                  </label>

                  <output htmlFor="idle-timeout">
                    {idleResetSeconds} SEC
                  </output>

                </div>

                <input
                  id="idle-timeout"
                  className="motion-threshold-slider"
                  type="range"
                  min="15"
                  max="300"
                  step="15"
                  value={idleResetSeconds}
                  onChange={(event) => {

                    const nextSeconds = Number(event.target.value);

                    idleResetMsRef.current = nextSeconds * 1000;

                    setIdleResetSeconds(nextSeconds);

                  }}
                  aria-label="Kiosk inactivity reset timeout"
                />

                <div className="range-scale">
                  <span>15 SECONDS</span>
                  <span>5 MINUTES</span>
                </div>

                <p className="motion-live-note">
                  Return to the opening screen after this period
                  without a qualifying movement.
                </p>

              </div>
            </div>

            <div className="panel-section">

              <div className="eyebrow">03 / VISUAL LAYER</div>

              <p className="panel-note">
                Choose how movement shapes the visual experience.
              </p>

              <div className="visual-mode-options">

                {/* Camera Silhouette */}

                <button
                  type="button"
                  className={`visual-mode-option ${
                    visualMode === 'silhouette' ? 'is-selected' : ''
                  }`}
                  aria-pressed={visualMode === 'silhouette'}
                  onClick={() => setVisualMode('silhouette')}
                >

                  <span className="visual-mode-icon">
                    <Camera size={21} />
                  </span>

                  <span className="visual-mode-copy">
                    <strong>Camera Silhouette</strong>
                    <small>
                      Live image, ghosting and motion trails
                    </small>
                  </span>

                  <span className="visual-mode-indicator" />

                </button>


                {/* Generative Shapes */}

                <button
                  type="button"
                  className={`visual-mode-option ${
                    visualMode === 'generative' ? 'is-selected' : ''
                  }`}
                  aria-pressed={visualMode === 'generative'}
                  onClick={() => setVisualMode('generative')}
                >

                  <span className="visual-mode-icon">
                    <Sparkles size={21} />
                  </span>

                  <span className="visual-mode-copy">
                    <strong>Generative Shapes</strong>
                    <small>
                      Organic forms, particles and dynamic colors
                    </small>
                  </span>

                  <span className="visual-mode-indicator" />

                </button>

              </div>

              <p className="panel-note">
                Visual behavior responds continuously to movement,
                independently of story reveals.
              </p>

            </div>

          </aside>
        </>
      )}

      {isInfoOpen && (
        <div className="modal-backdrop">

          <section
            className="info-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="info-title"
          >

            <div className="modal-heading">
              <div className="eyebrow">ABOUT THIS PROJECT</div>

              <button
                type="button"
                className="icon-button"
                aria-label="Close information"
                onClick={() => setIsInfoOpen(false)}
              >
                <X size={19} />
              </button>
            </div>

            <h2 id="info-title">MovementStory</h2>

            <p>
              MovementStory is an interactive narrative experiment.
              A story unfolds through the physical presence and movement
              of the visitor.
            </p>

            <p>
              Each visitor begins with a theme. An AI-generated story
              is then gradually revealed through movement in front
              of a camera.
            </p>

            <div className="info-divider" />

            <div className="eyebrow">HOW IT WORKS</div>

            <ol>
              <li>Choose a theme from the control panel.</li>
              <li>Allow the camera to initialize and the image to settle.</li>
              <li>Move within the camera's field of view.</li>
              <li>Each qualifying movement reveals another part of the story.</li>
              <li>Continue until the story is complete.</li>
            </ol>

            <p className="info-footnote">
              Camera frames are analyzed locally in your browser.
              They are never uploaded to the AI service.
            </p>

            <p className="info-footnote">
              Created by <a href="https://ccastellanos.com" target="_blank">Carlos Castellanos</a>
            </p>

          </section>

        </div>
      )}

      {screen === 'setup' && (
        <section className="setup-screen">
          <div className="eyebrow">A MOTION-ACTIVATED STORY GENERATOR</div>
          <h1>Some stories<br /><em>need a body.</em></h1>

          <p className="intro-copy">
            Open the control panel to choose a theme, or begin with
            the default. Then step into the frame. Each deliberate
            movement will uncover another part of a story.
          </p>

          {errorMessage && <div className="error-message" role="alert">{errorMessage}</div>}

          <button className="primary-button" onClick={startExperience}>
            <span>Begin the story</span><span aria-hidden="true">↗</span>
          </button>
          <p className="privacy-note"><span className="privacy-dot" /> Camera frames are analyzed on this device and are never uploaded.</p>
          <div className="bottom-instruction">YOU WILL NEED A CAMERA · MOVE AT YOUR OWN PACE</div>
        </section>
      )}

      {screen === 'loading' && (
        <section className="loading-screen" aria-live="polite">
          <div className="loading-orbit"><span /><span /><span /></div>
          <div className="eyebrow">PREPARING YOUR STORY</div>
          <h2>Finding the first words.</h2>
          <p>Allow camera access, then give the story a moment to gather.</p>
        </section>
      )}

      {(screen === 'active' || screen === 'complete') && story && (
        <section className="story-screen">
          <VisualLayer
            mode={visualMode}
            video={videoRef.current}
            motionScore={motionScore}
          />
          <div className="story-heading">
            <div>
              <div className="eyebrow">A STORY IN TEN MOVEMENTS</div>
              <h1>{story.title}</h1>
            </div>
            <button className="text-button" onClick={resetExperience}>Start over ↗</button>
          </div>

          <div className="progress-row">
            <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
            <span className="progress-count">{String(revealedCount).padStart(2, '0')} / 10</span>
          </div>

          <div className="fragments" aria-live="polite" aria-relevant="additions">
            {story.fragments.slice(0, revealedCount).map((fragment, index) => (
              <article className={`fragment ${index === revealedCount - 1 ? 'fragment-new' : ''}`} key={index}>
                <span className="fragment-number">{String(index + 1).padStart(2, '0')}</span>
                <p>{fragment}</p>
              </article>
            ))}
            {revealedCount === 0 && (
              <div className="waiting-message">
                <span className="waiting-pulse" />
                <p>Stand within view.<br /><em>Let the room become still.</em></p>
              </div>
            )}
          </div>

          <div className="movement-footer">
            <div className="movement-status">
              <span className={`status-indicator ${screen === 'complete' ? 'status-complete' : ''}`} />
              <span>{screen === 'complete' ? 'STORY COMPLETE' : statusMessage || 'WAITING FOR MOVEMENT'}</span>
            </div>
            {screen === 'active' ? (
              <div className="motion-meter" aria-label="Movement detector activity">
                <span>MOTION</span>
                <div className="meter-track"><i style={{ width: `${motionPercent}%` }} /></div>
              </div>
            ) : (
              <div className="reset-countdown">RESET IN {secondsToReset ?? 45}s</div>
            )}
          </div>
        </section>
      )}

      <footer className="site-footer">
        <span>MOVE / REVEAL / REMEMBER</span>
        <span>AN EXPERIMENT IN EMBODIED STORYTELLING</span>
      </footer>
    </main>
  );
}
