
import { useEffect, useRef } from 'react';

type VisualLayerMode = 'silhouette' | 'generative';

type VisualLayerProps = {
  mode: VisualLayerMode;
  video: HTMLVideoElement | null;
  motionScore: number;
};

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  phase: number;
};

const PARTICLE_COUNT = 85;
const PARTICLE_SPEED = 0.15; // Particle movement speed

// Motion is normalized to an intensity of 0–1.
// A score of 12% or greater produces maximum visual intensity.
const MOTION_FULL_SCALE = 0.12;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

function createParticles(): Particle[] {
  return Array.from({ length: PARTICLE_COUNT }, () => ({
    x: Math.random(),
    y: Math.random(),
    vx: (Math.random() - 0.5) * 0.0005,
    vy: (Math.random() - 0.5) * 0.0005,
    radius: 1 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
  }));
}

// Crop the camera image to fill the canvas without distortion.
function drawVideoCover(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  width: number,
  height: number,
) {
  const videoWidth = video.videoWidth;
  const videoHeight = video.videoHeight;

  if (!videoWidth || !videoHeight) return;

  let sx = 0;
  let sy = 0;
  let sw = videoWidth;
  let sh = videoHeight;

  const videoAspect = videoWidth / videoHeight;
  const canvasAspect = width / height;

  if (videoAspect > canvasAspect) {
    sw = videoHeight * canvasAspect;
    sx = (videoWidth - sw) / 2;
  } else {
    sh = videoWidth / canvasAspect;
    sy = (videoHeight - sh) / 2;
  }

  context.drawImage(
    video,
    sx,
    sy,
    sw,
    sh,
    0,
    0,
    width,
    height,
  );
}

// Draw a softly irregular, organic shape.
function drawOrganicBlob(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  time: number,
  phase: number,
  intensity: number,
) {
  context.save();
  context.translate(x, y);
  context.rotate(Math.sin(time * 0.3 + phase) * 0.35);

  const pointCount = 32;
  const points: { x: number; y: number }[] = [];

  for (let i = 0; i < pointCount; i += 1) {
    const angle = (i / pointCount) * Math.PI * 2;

    const distortion =
      1 +
      0.12 * Math.sin(angle * 3 + time + phase) +
      0.06 * Math.sin(angle * 5 - time * 0.7 + phase);

    points.push({
      x: Math.cos(angle) * radiusX * distortion,
      y: Math.sin(angle) * radiusY * distortion,
    });
  }

  context.beginPath();

  const firstMidX = (points[0].x + points[1].x) / 2;
  const firstMidY = (points[0].y + points[1].y) / 2;

  context.moveTo(firstMidX, firstMidY);

  for (let i = 1; i <= pointCount; i += 1) {
    const point = points[i % pointCount];
    const next = points[(i + 1) % pointCount];

    const midX = (point.x + next.x) / 2;
    const midY = (point.y + next.y) / 2;

    context.quadraticCurveTo(
      point.x,
      point.y,
      midX,
      midY,
    );
  }

  context.closePath();

  const radius = Math.max(radiusX, radiusY);
  const opacity = 0.08 + intensity * 0.12;

  const gradient = context.createRadialGradient(
    -radiusX * 0.2,
    -radiusY * 0.2,
    0,
    0,
    0,
    radius,
  );

  gradient.addColorStop(
    0,
    `rgba(214, 243, 106, ${opacity})`,
  );

  gradient.addColorStop(
    0.6,
    `rgba(120, 145, 65, ${opacity * 0.5})`,
  );

  gradient.addColorStop(1, 'rgba(16, 16, 15, 0)');

  context.fillStyle = gradient;
  context.shadowBlur = 24 + intensity * 25;
  context.shadowColor = 'rgba(214, 243, 106, 0.2)';
  context.fill();

  context.restore();
}

export default function VisualLayer({
  mode,
  video,
  motionScore,
}: VisualLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Keep the latest score available to the animation loop
  // without restarting requestAnimationFrame on every score update.
  const motionScoreRef = useRef(motionScore);
  motionScoreRef.current = motionScore;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');

    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let frameId = 0;
    let previousFrameTime = 0;
    let smoothedIntensity = 0;

    const particles = createParticles();
    
    // Create a reusable particle glow texture.
    // We render this once instead of calculating shadowBlur
    // independently for every particle on every frame.

    const particleGlow = document.createElement('canvas');

    particleGlow.width = 64;
    particleGlow.height = 64;

    const glowContext = particleGlow.getContext('2d');

    if (glowContext) {
        const gradient = glowContext.createRadialGradient(
            32, 32, 0,
            32, 32, 32
        );

        gradient.addColorStop(
            0,
            'rgba(214, 243, 106, 0.65)'
        );

        gradient.addColorStop(
            0.25,
            'rgba(214, 243, 106, 0.30)'
        );

        gradient.addColorStop(
            0.6,
            'rgba(214, 243, 106, 0.08)'
        );

        gradient.addColorStop(
            1,
            'rgba(214, 243, 106, 0)'
        );

        glowContext.fillStyle = gradient;
        glowContext.fillRect(0, 0, 64, 64);
    }

    // Make the canvas responsive and account for high-density displays.
    const resizeCanvas = () => {
      const bounds = canvas.getBoundingClientRect();

      if (!bounds.width || !bounds.height) return;

      width = bounds.width;
      height = bounds.height;

      // reduce canvas resolution so it isn't slow on older machines
      /*
      const pixelRatio = Math.min(
        window.devicePixelRatio || 1,
        2,
      );
      */
     const pixelRatio = 1;

      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);

      context.setTransform(
        pixelRatio,
        0,
        0,
        pixelRatio,
        0,
        0,
      );
    };

    resizeCanvas();

    const resizeObserver = new ResizeObserver(resizeCanvas);
    resizeObserver.observe(canvas);

    window.addEventListener('resize', resizeCanvas);

    // ==========================================
    // MODE 1: CAMERA SILHOUETTE
    // ==========================================

    const drawSilhouette = (intensity: number) => {
      // Slowly fade previous frames to create ghosting.
      context.globalCompositeOperation = 'source-over';
      context.fillStyle = 'rgba(16, 16, 15, 0.12)';
      context.fillRect(0, 0, width, height);

      if (video && video.readyState >= 2) {
        context.save();

        // Mirror the image, as is conventional with a selfie camera.
        context.translate(width, 0);
        context.scale(-1, 1);

        // Bright areas become emphasized; dark areas recede.
        context.globalCompositeOperation = 'screen';
        context.globalAlpha = 0.38 + intensity * 0.24;

        context.filter =
          `grayscale(1) contrast(${2 + intensity * 1.4}) ` +
          `brightness(${1.05 + intensity * 0.15})`;

        drawVideoCover(context, video, width, height);

        context.restore();
      }

      // Add a subtle green glow as movement increases.
      const glowRadius = Math.max(width, height) * 0.55;

      const glow = context.createRadialGradient(
        width * 0.5,
        height * 0.5,
        0,
        width * 0.5,
        height * 0.5,
        glowRadius,
      );

      glow.addColorStop(
        0,
        `rgba(214, 243, 106, ${intensity * 0.17})`,
      );

      glow.addColorStop(1, 'rgba(214, 243, 106, 0)');

      context.save();
      context.globalCompositeOperation = 'screen';
      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);
      context.restore();

      // Subtle scan lines give the image a video-art quality.
      context.save();
      context.fillStyle = 'rgba(214, 243, 106, 0.025)';

      for (let y = 0; y < height; y += 5) {
        context.fillRect(0, y, width, 1);
      }

      context.restore();
    };

    // ==========================================
    // MODE 2: GENERATIVE SHAPES
    // ==========================================

    const drawGenerative = (
      intensity: number,
      time: number,
      delta: number,
    ) => {
      const step = delta / 16.67;

      // Preserve a little of the previous frame for visual trails.
      context.globalCompositeOperation = 'source-over';
      context.fillStyle = 'rgba(16, 16, 15, 0.12)';
      context.fillRect(0, 0, width, height);

      const cx =
        width * (0.5 + Math.sin(time * 0.2) * 0.07);

      const cy =
        height * (0.5 + Math.cos(time * 0.16) * 0.08);

      // Broad atmospheric glow.
      const glow = context.createRadialGradient(
        cx,
        cy,
        0,
        cx,
        cy,
        Math.max(width, height) * 0.6,
      );

      glow.addColorStop(
        0,
        `rgba(214, 243, 106, ${0.035 + intensity * 0.12})`,
      );

      glow.addColorStop(
        0.55,
        `rgba(95, 115, 50, ${0.025 + intensity * 0.06})`,
      );

      glow.addColorStop(1, 'rgba(16, 16, 15, 0)');

      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);

      // Two large organic forms.
      const size = Math.min(width, height);

      drawOrganicBlob(
        context,
        cx,
        cy,
        size * (0.20 + intensity * 0.09),
        size * (0.12 + intensity * 0.07),
        time * 0.5,
        0,
        intensity,
      );

      drawOrganicBlob(
        context,
        width * (0.24 + Math.sin(time * 0.13) * 0.08),
        height * 0.68,
        size * 0.12,
        size * 0.09,
        time * 0.35,
        2.4,
        intensity,
      );

      // Update particle positions.
      for (const particle of particles) {
        const dx = particle.x - 0.5;
        const dy = particle.y - 0.5;

        // Gentle orbital motion, amplified by visitor movement.
        const radialForce = intensity * 0.00045 * step;
        const orbitalForce = 0.00012 * step;

        particle.vx += dx * radialForce - dy * orbitalForce;
        particle.vy += dy * radialForce + dx * orbitalForce;

        particle.vx +=
          Math.cos(time * 0.4 + particle.phase) *
          0.00004 *
          step;

        particle.vy +=
          Math.sin(time * 0.35 + particle.phase) *
          0.00004 *
          step;

        particle.vx *= 0.992;
        particle.vy *= 0.992;

        particle.x += particle.vx * step * PARTICLE_SPEED;
        particle.y += particle.vy * step * PARTICLE_SPEED;

        // Wrap particles around the edges.
        if (particle.x < -0.05) particle.x = 1.05;
        if (particle.x > 1.05) particle.x = -0.05;
        if (particle.y < -0.05) particle.y = 1.05;
        if (particle.y > 1.05) particle.y = -0.05;
      }

      // Connect nearby particles with very faint lines.
      const maxDistance = Math.min(width, height) * 0.23;

      context.save();
      context.globalCompositeOperation = 'screen';
      context.lineWidth = 0.7;

      for (let i = 0; i < particles.length; i += 1) {
        for (let j = i + 1; j < particles.length; j += 1) {
          const a = particles[i];
          const b = particles[j];

          const dx = (a.x - b.x) * width;
          const dy = (a.y - b.y) * height;
          const distance = Math.sqrt(dx * dx + dy * dy);

          if (distance < maxDistance) {
            const alpha =
              (1 - distance / maxDistance) *
              (0.025 + intensity * 0.09);

            context.strokeStyle =
              `rgba(214, 243, 106, ${alpha})`;

            context.beginPath();
            context.moveTo(a.x * width, a.y * height);
            context.lineTo(b.x * width, b.y * height);
            context.stroke();
          }
        }
      }

      // Draw individual particles using reusable glow sprites (for better performance).
      for (const particle of particles) {
        const x = particle.x * width;
        const y = particle.y * height;

        const radius = particle.radius * (1 + intensity * 1.8);

        // Draw the pre-rendered glow.
        const glowSize = Math.max(8, radius * 9);

        context.globalAlpha = 0.4 + intensity * 0.35;

        context.drawImage(
            particleGlow,
            x - glowSize / 2,
            y - glowSize / 2,
            glowSize,
            glowSize
        );

        // Draw the sharper particle center.
        context.globalAlpha = 1;

        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);

        context.fillStyle = 'rgba(214, 243, 106, 0.75)';
        context.fill();
      }

      context.restore();
    };

    // ==========================================
    // SHARED ANIMATION LOOP
    // ==========================================

    const animate = (now: number) => {
      frameId = requestAnimationFrame(animate);

      const delta = previousFrameTime
        ? Math.min(40, now - previousFrameTime)
        : 16.67;

      previousFrameTime = now;

      // Smooth the incoming motion score so visual changes
      // feel organic rather than jumpy.
      const targetIntensity = clamp(
        motionScoreRef.current / MOTION_FULL_SCALE,
        0,
        1,
      );

      smoothedIntensity +=
        (targetIntensity - smoothedIntensity) * 0.12;

      const time = now * 0.001;

      if (mode === 'silhouette') {
        drawSilhouette(smoothedIntensity);
      } else {
        drawGenerative(smoothedIntensity, time, delta);
      }
    };

    frameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', resizeCanvas);
    };
  }, [mode, video]);

  return (
    <div
      className={`visual-layer visual-layer-${mode}`}
      aria-hidden="true"
    >
      <canvas
        ref={canvasRef}
        className="visual-layer-canvas"
      />
    </div>
  );
}
