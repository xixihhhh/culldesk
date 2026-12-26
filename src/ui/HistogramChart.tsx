import { useEffect, useRef } from 'react';
import type { ExposureAudit, HistogramSummary } from '../engine/types';

interface HistogramChartProps {
  histogram: HistogramSummary;
  exposure: ExposureAudit;
  theme: 'dark' | 'light';
}

export function HistogramChart({ histogram, exposure, theme }: HistogramChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = 248;
    const height = 78;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const isDark = theme === 'dark';

    // Subtle darkroom exposure zone hairlines (25%, 50%, 75%)
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(20,20,22,0.08)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gx = Math.round(width * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, 2);
      ctx.lineTo(gx, height - 2);
      ctx.stroke();
    }

    const drawChannel = (bins: number[], fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(0, height);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * width;
        const y = height - Math.max(0, Math.min(1, bins[i] ?? 0)) * (height - 8);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * width;
        const y = height - Math.max(0, Math.min(1, bins[i] ?? 0)) * (height - 8);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    // Subtle RGB channels (desaturated darkroom precision)
    drawChannel(
      histogram.red,
      isDark ? 'rgba(239,68,68,0.12)' : 'rgba(220,38,38,0.10)',
      isDark ? 'rgba(239,68,68,0.38)' : 'rgba(220,38,38,0.34)',
    );
    drawChannel(
      histogram.green,
      isDark ? 'rgba(34,197,94,0.10)' : 'rgba(22,163,74,0.09)',
      isDark ? 'rgba(34,197,94,0.35)' : 'rgba(22,163,74,0.30)',
    );
    drawChannel(
      histogram.blue,
      isDark ? 'rgba(161,161,170,0.10)' : 'rgba(82,82,91,0.10)',
      isDark ? 'rgba(161,161,170,0.32)' : 'rgba(82,82,91,0.28)',
    );

    // Primary luminance curve
    drawChannel(
      histogram.luma,
      isDark ? 'rgba(244,244,245,0.20)' : 'rgba(20,20,22,0.18)',
      isDark ? 'rgba(244,244,245,0.82)' : 'rgba(20,20,22,0.78)',
    );

    // Shadow crush warning indicator (top-left triangle)
    const shadowWarn = exposure.crushedShadowsPct >= 24;
    ctx.fillStyle = shadowWarn ? '#EF4444' : isDark ? 'rgba(255,255,255,0.14)' : 'rgba(20,20,22,0.15)';
    ctx.beginPath();
    ctx.moveTo(3, 3);
    ctx.lineTo(10, 3);
    ctx.lineTo(3, 10);
    ctx.closePath();
    ctx.fill();

    // Highlight clip warning indicator (top-right triangle)
    const highWarn = exposure.blownHighlightsPct >= 7;
    ctx.fillStyle = highWarn
      ? exposure.blownHighlightsPct >= 14
        ? '#EF4444'
        : '#F59E0B'
      : isDark
        ? 'rgba(255,255,255,0.14)'
        : 'rgba(20,20,22,0.15)';
    ctx.beginPath();
    ctx.moveTo(width - 3, 3);
    ctx.lineTo(width - 10, 3);
    ctx.lineTo(width - 3, 10);
    ctx.closePath();
    ctx.fill();
  }, [histogram, exposure, theme]);

  return (
    <canvas
      ref={canvasRef}
      className="histogram-canvas"
      aria-label="256-bin exposure histogram"
    />
  );
}
