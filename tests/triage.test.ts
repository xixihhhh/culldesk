import { describe, expect, it } from 'vitest';
import { buildSampleGallerySession } from '../src/engine/samples';
import {
  createInitialTriageState,
  estimateSlimmedStorage,
  formatBytes,
  generateCleanupScript,
  getFilteredPhotos,
  mapKeyboardShortcutToAction,
  triageReducer,
} from '../src/engine/triage';

describe('Keyboard Triage State Machine, Safe Cleanup Scripts & Storage Slimmer', () => {
  const sample = buildSampleGallerySession(240, 160);

  it('initializes selectedPhotoId to first stack Crown Pick and snaps loupe to its focal point', () => {
    const state = createInitialTriageState(sample.photos, sample.stacks);
    expect(state.selectedPhotoId).toBe(sample.stacks[0].crownPhotoId);
    expect(state.activeStackId).toBe(sample.stacks[0].id);
    const crown = sample.photos.find((p) => p.id === state.selectedPhotoId)!;
    expect(state.loupeCenter).toEqual({
      x: crown.metrics.focalPoint.x,
      y: crown.metrics.focalPoint.y,
    });
  });

  it('maps Lightroom / Photo Mechanic shortcuts accurately', () => {
    expect(mapKeyboardShortcutToAction('p', 'p1')).toEqual({
      type: 'SET_FLAG',
      photoId: 'p1',
      flag: 'pick',
    });
    expect(mapKeyboardShortcutToAction('X', 'p1')).toEqual({
      type: 'SET_FLAG',
      photoId: 'p1',
      flag: 'reject',
    });
    expect(mapKeyboardShortcutToAction('u', 'p1')).toEqual({
      type: 'SET_FLAG',
      photoId: 'p1',
      flag: 'unflagged',
    });
    expect(mapKeyboardShortcutToAction('j', 'p1')).toEqual({ type: 'STEP_PHOTO', delta: 1 });
    expect(mapKeyboardShortcutToAction('ArrowLeft', 'p1')).toEqual({
      type: 'STEP_PHOTO',
      delta: -1,
    });
    expect(mapKeyboardShortcutToAction('c', 'p1')).toEqual({ type: 'TOGGLE_COMPARE' });
    expect(mapKeyboardShortcutToAction(' ', 'p1')).toEqual({ type: 'TOGGLE_LOUPE' });
    expect(mapKeyboardShortcutToAction('5', 'p1')).toEqual({
      type: 'SET_RATING',
      photoId: 'p1',
      rating: 5,
    });
    expect(mapKeyboardShortcutToAction('z', 'p1')).toBeNull();
  });

  it('updates flags, ratings, and wraps step navigation across photos', () => {
    let state = createInitialTriageState(sample.photos, sample.stacks);
    const firstId = state.selectedPhotoId!;

    state = triageReducer(state, { type: 'SET_FLAG', photoId: firstId, flag: 'reject' });
    expect(state.photos.find((p) => p.id === firstId)?.flag).toBe('reject');

    state = triageReducer(state, { type: 'SET_RATING', photoId: firstId, rating: 4 });
    expect(state.photos.find((p) => p.id === firstId)?.rating).toBe(4);

    state = triageReducer(state, { type: 'STEP_PHOTO', delta: -1 });
    expect(state.selectedPhotoId).toBe(sample.photos[sample.photos.length - 1].id);

    state = triageReducer(state, { type: 'STEP_PHOTO', delta: 1 });
    expect(state.selectedPhotoId).toBe(sample.photos[0].id);
  });

  it('toggles Compare Loupe view, clamps pan coordinates, and snaps back to subject eye', () => {
    let state = createInitialTriageState(sample.photos, sample.stacks);
    state = triageReducer(state, { type: 'TOGGLE_COMPARE' });
    expect(state.viewMode).toBe('compare');

    state = triageReducer(state, { type: 'SET_LOUPE_ZOOM', zoom: 4 });
    expect(state.loupeZoom).toBe(4);

    state = triageReducer(state, { type: 'SET_LOUPE_CENTER', x: -0.5, y: 1.9 });
    expect(state.loupeCenter).toEqual({ x: 0.05, y: 0.95 });

    state = triageReducer(state, { type: 'SNAP_TO_SUBJECT' });
    const crown = sample.photos.find((p) => p.id === sample.stacks[0].crownPhotoId)!;
    expect(state.loupeCenter).toEqual({
      x: crown.metrics.focalPoint.x,
      y: crown.metrics.focalPoint.y,
    });
  });

  it('executes 1-click AUTO_CULL crowning every burst winner as Pick and rejecting non-crowns', () => {
    let state = createInitialTriageState(sample.photos, sample.stacks);
    state = triageReducer(state, { type: 'RESET_FLAGS' });
    expect(state.photos.every((p) => p.flag === 'unflagged' && p.rating === 0)).toBe(true);

    state = triageReducer(state, { type: 'AUTO_CULL' });
    const picks = getFilteredPhotos(state.photos, 'picks');
    const rejects = getFilteredPhotos(state.photos, 'rejects');
    expect(picks).toHaveLength(3);
    expect(picks.every((p) => p.isCrownPick)).toBe(true);
    expect(rejects).toHaveLength(9);
  });

  it('filters photos accurately by picks, rejects, crowns, and unflagged', () => {
    const state = createInitialTriageState(sample.photos, sample.stacks);
    expect(getFilteredPhotos(state.photos, 'all')).toHaveLength(12);
    expect(getFilteredPhotos(state.photos, 'crowns')).toHaveLength(3);
    expect(getFilteredPhotos(state.photos, 'picks').length).toBeGreaterThanOrEqual(3);
    expect(getFilteredPhotos(state.photos, 'rejects').length).toBeGreaterThanOrEqual(1);
  });

  it('generates safe non-destructive macOS/Linux .sh script with POSIX quoting and NEVER rm', () => {
    const sh = generateCleanupScript(["IMG_01.JPG", "it's blurry 02.jpg"], 'sh');
    expect(sh).toContain('#!/usr/bin/env bash');
    expect(sh).toContain('mkdir -p "$REJECT_DIR"');
    expect(sh).toContain(`mv -n 'IMG_01.JPG' "$REJECT_DIR/"`);
    expect(sh).toContain(`'it'\\''s blurry 02.jpg'`);
    expect(sh).not.toMatch(/\brm\s+-/);
  });

  it('generates safe non-destructive Windows .bat script with CRLF and move /-Y', () => {
    const bat = generateCleanupScript(['SHIBUYA_0413.JPG', 'GINZA_0881.JPG'], 'bat');
    expect(bat).toContain('@echo off\r\n');
    expect(bat).toContain('move /-Y "SHIBUYA_0413.JPG" "%REJECT_DIR%\\"');
    expect(bat).not.toMatch(/\bdel\s+/i);
  });

  it('estimates higher storage savings for WebP vs JPEG and smaller maxLongEdge', () => {
    const webp = estimateSlimmedStorage(sample.photos, {
      format: 'image/webp',
      quality: 0.85,
      maxLongEdge: 0,
    });
    const jpeg = estimateSlimmedStorage(sample.photos, {
      format: 'image/jpeg',
      quality: 0.92,
      maxLongEdge: 0,
    });
    const webpResized = estimateSlimmedStorage(sample.photos, {
      format: 'image/webp',
      quality: 0.85,
      maxLongEdge: 2048,
    });

    expect(webp.totalSavedBytes).toBeGreaterThan(jpeg.totalSavedBytes);
    expect(webp.totalSavedPct).toBeGreaterThan(60);
    expect(webpResized.slimmedPicksBytes).toBeLessThanOrEqual(webp.slimmedPicksBytes);
  });

  it('formats byte counts cleanly across B, KB, MB, and GB', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });
});
