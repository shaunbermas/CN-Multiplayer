// Graphics quality store (no React Three Fiber import, so the menu chunk stays small): the tier (STAGE_01_LIGHTING.json qualityTiers) and the render resolution.
// Default is High with every lighting effect on (decision 026). Unless the URL pins a tier
// (?quality=low|medium|high), an adaptive monitor keeps the frame rate smooth: when the average frame rate
// stays under MIN_FPS it first lowers the resolution, then steps the tier down (high -> medium -> low).
// In play it never steps the tier back up, so the picture does not flicker between tiers; each stage load starts on
// that stage's remembered setting and is checked behind the loading screen (stageWarm, decision 088).
import { useSyncExternalStore } from 'react';
import { settings } from '../ui/settings.ts';
import { benchmarkDevice, cachedBench, type BenchResult } from './benchmark.ts';

export type Quality = 'low' | 'medium' | 'high';
export const QUALITY_ORDER: Quality[] = ['low', 'medium', 'high'];

/** Average frame rate below which the monitor lowers quality. */
/** Decision 090: 55 (was 50). A 60 Hz screen below about 55 fps already shows dropped frames as judder. */
export const MIN_FPS = 55;
/** Seconds ignored after a start or a change (shader compiles, texture uploads). */
export const WARMUP_S = 2.5;
/** Seconds of frames averaged per decision. */
export const WINDOW_S = 2;
/**
 * Highest render resolution multiplier. Optimisation pass (25 Nov 2026): 1.25 (was 1.5). With 4x MSAA now on the
 * High path it looks at least as clean as 1.5 without it did, and a Retina laptop shades about 30 % fewer pixels.
 */
const MAX_DPR = 1.25;

/**
 * Bumped when a stage loads or its shaders finish compiling (performance pass, 26 Nov 2026): the monitor then starts
 * a new warm-up, so the one-off hitch of building a stage is never read as a slow machine (it used to cost a
 * resolution step, and on a slow laptop eventually a tier, at every stage change).
 */
export const warmupEpoch = { n: 0 };
export function restartWarmup() { warmupEpoch.n++; }

/**
 * Stage start-up (owner, 17 Dec 2026: "The loading of the game is too long, it's lag when it starts ... Load right
 * away the setting that matches their device not while playing the game"). Behind the loading screen a stage:
 *  1. compiles every shader in parallel (KHR_parallel_shader_compile) while the canvas draws nothing. Drawing
 *     earlier made the browser compile them one by one inside the first frames: the freeze at the start;
 *  2. draws a few real frames, still hidden, and times them. Too slow for this machine: it lowers the resolution,
 *     then the tier, and times again, so play starts on the setting this computer can hold;
 *  3. remembers that setting for this graphics chip and stage, so the next load starts there directly.
 * HOLD_MAX_MS is a safety net: the loading screen never stays up longer because of this.
 */
export const stageWarm = { stage: '', tier: '', since: 0, probing: false };
/**
 * Decision 097: where the scene is really drawn. Stage 01 High draws through a post-processing composer, into an
 * offscreen target, and three.js builds a different shader for a target (linear colour, no tone mapping) than for
 * the canvas. The warm-up compiles against this target, so things that only appear later (the ice when somebody is
 * caught) are ready; before, five shaders compiled the moment a player froze. Null when drawing straight to canvas.
 */
export const sceneTarget: { rt: unknown } = { rt: null };
export const HOLD_MAX_MS = 12_000;
function held(): boolean {
  const now = typeof performance === 'undefined' ? 0 : performance.now();
  if (!stageWarm.since) stageWarm.since = now;
  return now - stageWarm.since < HOLD_MAX_MS;
}
/** True while the canvas should hold its frame: the stage's shaders for the current tier are not compiled yet. */
export function stageCompiling(stageId: string): boolean {
  if (stageWarm.probing) return false;
  if (stageWarm.stage === stageId && stageWarm.tier === quality.tier) return false;
  return held();
}
/** True while the loading screen should stay up: the stage has not finished compiling and choosing its setting. */
export function stageLoading(stageId: string): boolean {
  return stageWarm.stage !== stageId && held();
}

/** The setting this graphics chip settled on for a stage, last time (start-up probe or the in-play monitor). */
const PROFILE_KEY = 'cn-trials-perf-v2'; // v2 (decision 092): settings saved before decisions 090-091 are dropped, so the menu check decides again
type Profile = Record<string, { tier: Quality; dpr: number }>;
function readProfile(): Profile {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}') as Profile; } catch { return {}; }
}
export function savedSetting(stageId: string): { tier: Quality; dpr: number } | null {
  const v = readProfile()[`${quality.gpu}|${stageId}`];
  return v && QUALITY_ORDER.includes(v.tier) && v.dpr > 0 ? v : null;
}
export function saveSetting(stageId: string): void {
  if (quality.urlPinned) return;
  try {
    const p = readProfile();
    p[`${quality.gpu}|${stageId}`] = { tier: quality.tier, dpr: quality.dpr };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch { /* private mode: nothing remembered */ }
}
/** The tier and resolution a stage starts on: the remembered setting, else the device default. */
export function startSetting(stageId: string): { tier: Quality; dpr: number } {
  const top = dprSteps()[0];
  if (quality.urlPinned) return { tier: quality.tier, dpr: quality.dpr };
  const saved = savedSetting(stageId);
  const dflt = deviceDefault();
  const tier = quality.pinned ? quality.tier : saved?.tier ?? dflt.tier;
  const dpr = Math.min(top, saved?.dpr ?? dflt.dpr);
  return { tier, dpr };
}

export interface QualityChange { at: number; from: string; to: string; fps: number }

function pinnedFromUrl(): Quality | null {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('quality');
  return q === 'low' || q === 'medium' || q === 'high' ? q : null;
}

// The URL wins (tests, support links); otherwise the player's saved Settings choice; otherwise Auto.
const pinned = pinnedFromUrl() ?? (settings.graphics === 'auto' ? null : settings.graphics);
const deviceDpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;

/**
 * The graphics chip's name, read once from a throwaway WebGL context ('' when unknown). Owner 15 Dec 2026: "User
 * should be able to play it in an oldest intel macos laptop without any lag or delay". Integrated Intel graphics
 * (every Intel Mac without a separate GPU) start Auto on Low at 1x resolution, instead of starting on High and
 * stuttering for the 15-20 s the monitor needs to step all the way down. ?gpu=... overrides it (tests).
 */
function gpuName(): string {
  if (typeof document === 'undefined') return '';
  const fake = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('gpu');
  if (fake) return fake;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch { return ''; }
}
const gpu = gpuName();
/** Integrated Intel graphics (HD, Iris, UHD, Xe): the reference low-end machine (roadmap decision D). */
export const weakGpu = /intel/i.test(gpu) && !/arc/i.test(gpu);
/** No graphics chip at all: the browser draws in software (decision 090: "lag free ... even without any GPU"). */
export const softwareGpu = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);

/** The main-menu graphics check's choice for this chip, remembered from an earlier visit (decision 090). */
const bench0 = typeof localStorage === 'undefined' ? null : cachedBench(gpu);
const deviceDefault = (): { tier: Quality; dpr: number } => {
  const b = cachedBench(gpu);
  return b ? { tier: b.tier, dpr: b.dpr } : softwareGpu ? { tier: 'low', dpr: 0.6 } : { tier: weakGpu ? 'low' : 'high', dpr: weakGpu ? 1 : MAX_DPR };
};

export const quality = {
  tier: (pinned ?? deviceDefault().tier) as Quality,
  /** The graphics chip's name ('' when the browser hides it). */
  gpu,
  /** True when the URL or Settings chose the tier: the adaptive monitor then never changes the tier. */
  pinned: pinned !== null,
  /** True when the URL chose it (tests, support links): the monitor then leaves the resolution alone too. */
  urlPinned: pinnedFromUrl() !== null,
  dpr: Math.min(deviceDpr, MAX_DPR, pinnedFromUrl() ? MAX_DPR : deviceDefault().dpr),
  /** The main-menu graphics check (null until it has run). */
  bench: bench0 as BenchResult | null,
  /** Last measured average frame rate (0 until the first window completes). */
  fps: 0,
  changes: [] as QualityChange[],
};

const listeners = new Set<() => void>();
function emit() { for (const l of listeners) l(); }
function subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); }

export function setQuality(tier: Quality) {
  if (tier === quality.tier) return;
  quality.tier = tier;
  emit();
}

/** Settings screen: Auto (High with the adaptive fallback) or a pinned tier. */
export function applyGraphicsSetting(g: 'auto' | Quality) {
  if (g === 'auto') { quality.pinned = false; setQuality(deviceDefault().tier); return; }
  quality.pinned = true;
  setQuality(g);
}

/** React hook: the current tier, re-rendering when it changes. */
export function useQuality(): Quality {
  return useSyncExternalStore(subscribe, () => quality.tier, () => quality.tier);
}

/**
 * Render-resolution steps the monitor uses before it touches the tier (optimisation pass, 25 Nov 2026): a slow
 * frame first costs a little sharpness, never the High effects. The top step is the device's own ratio, capped.
 */
export function dprSteps(device = deviceDpr): number[] {
  const top = Math.min(device, MAX_DPR);
  // final pass (18 Dec 2026, owner: "smooth and playable in all desktop devices without using a GPU"): a browser
  // drawing in software also gets 0.6 and 0.5, a quarter of the pixels of 1x, since every pixel costs CPU time there.
  const steps = [top, 1.25, 1, 0.85, ...(weakGpu || softwareGpu ? [0.75] : []), ...(softwareGpu ? [0.6, 0.5] : [])].filter((d) => d <= top + 1e-6);
  return [...new Set(steps.map((d) => +d.toFixed(2)))].sort((a, b) => b - a);
}
/** Average frame rate above which the monitor gives sharpness back (one step at a time, resolution only). */
export const RECOVER_FPS = 59;
/** Frame rate below which the monitor may step the tier down once the resolution is at its lowest step. */
export const TIER_FPS = 45;
/** Frames longer than this (s) count as a stutter; more than HITCHES_MAX in one window is as bad as a low average. */
export const HITCH_S = 0.05;
export const HITCHES_MAX = 3;

/** The next lower step for the monitor, or null at the bottom: resolution steps first, then the tier. */
export function nextStepDown(tier: Quality, dpr: number, fps = 0): { tier: Quality; dpr: number } | null {
  const steps = dprSteps();
  const lower = steps.find((d) => d < dpr - 1e-6);
  if (lower !== undefined) return { tier, dpr: lower };
  if (fps >= TIER_FPS) return null; // a little under target: stay on this tier at the lowest resolution
  const i = QUALITY_ORDER.indexOf(tier);
  return i > 0 ? { tier: QUALITY_ORDER[i - 1], dpr } : null;
}

/** The next sharper resolution step (never a higher tier), or null at the top. */
export function nextStepUp(dpr: number): number | null {
  const higher = dprSteps().filter((d) => d > dpr + 1e-6);
  return higher.length ? higher[higher.length - 1] : null;
}


/**
 * Main menu (decision 090): measure this machine once, before any stage, and start on the setting it can hold.
 * Skipped when the URL pins the quality (tests) or a stage is already running.
 */
export async function checkDeviceOnMenu(): Promise<void> {
  if (quality.urlPinned || typeof window === 'undefined') return;
  const r = await benchmarkDevice(gpu, window.innerWidth, window.innerHeight, dprSteps());
  if (!r) return;
  quality.bench = r;
  if (stageWarm.stage || stageWarm.since) return; // a stage has started meanwhile: its own check decides
  quality.dpr = Math.min(dprSteps()[0], r.dpr);
  if (!quality.pinned) setQuality(r.tier);
}
