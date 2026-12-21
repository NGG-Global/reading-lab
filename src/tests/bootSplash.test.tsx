import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOOT_SPLASH_FADE_MS,
  BOOT_SPLASH_LIMIT_MS,
  BootSplash,
} from '../components/brand/BootSplash';
import {
  buildLogoBootTimeline,
  LOGO_BOOT_LETTER_COUNT,
  LOGO_BOOT_REDUCED_DURATION_MS,
  logoBootDuration,
} from '../components/brand/logoBootTimeline';

// jsdom אינו מממש את Web Animations API; כאן תחליף שמאפשר לסיים או לבטל כל אנימציה.
interface FakeAnimation {
  target: Element;
  options: KeyframeAnimationOptions;
  finish: () => void;
  cancel: ReturnType<typeof vi.fn>;
}

function installAnimate({ fail = false } = {}): FakeAnimation[] {
  const animations: FakeAnimation[] = [];
  function animate(
    this: Element,
    _keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ): Animation {
    if (fail) throw new TypeError('unsupported');
    let finish: () => void = () => undefined;
    let abort: () => void = () => undefined;
    const finished = new Promise<void>((resolve, reject) => {
      finish = resolve;
      abort = () => {
        reject(new DOMException('cancelled', 'AbortError'));
      };
    });
    const cancel = vi.fn(abort);
    animations.push({
      target: this,
      options: typeof options === 'object' ? options : {},
      finish,
      cancel,
    });
    return { finished, cancel } as unknown as Animation;
  }
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: animate,
  });
  return animations;
}

function prefersReducedMotion() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: query.includes('prefers-reduced-motion: reduce'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

/** Promise.all מסתיים אחרי כמה סבבי microtask. */
async function flushMicrotasks() {
  for (let round = 0; round < 10; round += 1) await Promise.resolve();
}

function splash(): HTMLElement | null {
  return document.querySelector('[data-boot-splash]');
}

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.useRealTimers();
});

describe('logo boot timeline', () => {
  it('keeps the timing of the supplied animation and ends within five seconds', () => {
    const steps = buildLogoBootTimeline(false);
    expect(logoBootDuration(steps)).toBe(3800);
    expect(BOOT_SPLASH_LIMIT_MS + BOOT_SPLASH_FADE_MS).toBeLessThan(5000);

    const letters = steps.filter((step) => step.part.startsWith('letter-'));
    expect(letters).toHaveLength(LOGO_BOOT_LETTER_COUNT);
    const delays = letters.map((step) => step.options.delay ?? 0);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    // "Test" מתחיל אחרי הפסקה קצרה מ-"Daniel".
    expect((delays[5] ?? 0) - (delays[4] ?? 0)).toBe(75 + 160);

    const last = steps.at(-1);
    expect(last?.part).toBe('ring');
    expect(last?.options.fill).toBe('forwards');
  });

  it('is a short fade only under reduced motion', () => {
    const steps = buildLogoBootTimeline(true);
    expect(steps.map((step) => step.part)).toEqual(['logo']);
    expect(logoBootDuration(steps)).toBe(LOGO_BOOT_REDUCED_DURATION_MS);
    expect(steps[0]?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
});

describe('BootSplash', () => {
  it('shows nothing where the browser cannot animate', () => {
    render(<BootSplash />);
    expect(splash()).toBeNull();
  });

  it('animates every part of the logo once, then fades out and removes itself', async () => {
    const animations = installAnimate();
    vi.useFakeTimers();
    render(<BootSplash />);

    const overlay = splash();
    expect(overlay).not.toBeNull();
    expect(overlay).toHaveAttribute('aria-hidden', 'true');
    expect(overlay).toHaveAttribute('data-boot-splash', 'playing');

    const steps = buildLogoBootTimeline(false);
    expect(animations).toHaveLength(steps.length);
    for (const step of steps) {
      expect(overlay?.querySelector(`[data-boot="${step.part}"]`)).not.toBeNull();
    }
    expect(animations.map(({ target }) => target.getAttribute('data-boot'))).toEqual(
      steps.map((step) => step.part),
    );

    await act(async () => {
      for (const animation of animations) animation.finish();
      await flushMicrotasks();
    });
    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
    expect(splash()).toHaveClass('opacity-0', 'pointer-events-none');

    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS);
    });
    expect(splash()).toBeNull();
    expect(animations.every(({ cancel }) => cancel.mock.calls.length === 1)).toBe(true);
  });

  it('is skipped by any key', () => {
    installAnimate();
    vi.useFakeTimers();
    render(<BootSplash />);

    fireEvent.keyDown(window, { key: 'a' });
    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS);
    });
    expect(splash()).toBeNull();
  });

  it('is skipped by a tap or click', () => {
    installAnimate();
    vi.useFakeTimers();
    render(<BootSplash />);

    const overlay = splash();
    expect(overlay).not.toBeNull();
    if (overlay) fireEvent.pointerDown(overlay);
    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS);
    });
    expect(splash()).toBeNull();
  });

  it('never stays longer than its limit, even if the browser never reports the end', () => {
    installAnimate();
    vi.useFakeTimers();
    render(<BootSplash />);

    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_LIMIT_MS - 1);
    });
    expect(splash()).toHaveAttribute('data-boot-splash', 'playing');
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS);
    });
    expect(splash()).toBeNull();
  });

  it('plays only a short fade under reduced motion, without the outline', async () => {
    prefersReducedMotion();
    const animations = installAnimate();
    render(<BootSplash />);

    expect(animations).toHaveLength(1);
    expect(animations[0]?.target.getAttribute('data-boot')).toBe('logo');
    expect(animations[0]?.options.duration).toBe(LOGO_BOOT_REDUCED_DURATION_MS);
    expect(splash()?.querySelector('[data-boot="outline"]')).toBeNull();

    await act(async () => {
      animations[0]?.finish();
      await flushMicrotasks();
    });
    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
  });

  it('does not block the interface when an animation cannot start', () => {
    installAnimate({ fail: true });
    vi.useFakeTimers();
    render(<BootSplash />);

    expect(splash()).toHaveAttribute('data-boot-splash', 'leaving');
    act(() => {
      vi.advanceTimersByTime(BOOT_SPLASH_FADE_MS);
    });
    expect(splash()).toBeNull();
  });

  it('cancels its animations when removed before the end', () => {
    const animations = installAnimate();
    const view = render(<BootSplash />);
    expect(animations.length).toBeGreaterThan(0);

    view.unmount();
    expect(animations.every(({ cancel }) => cancel.mock.calls.length === 1)).toBe(true);
  });
});
