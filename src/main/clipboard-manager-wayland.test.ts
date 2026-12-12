import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  writeText: vi.fn(),
  readText: vi.fn(),
}));

vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: mocks.run,
  }),
}));

vi.mock('electron', () => ({
  clipboard: {
    writeText: mocks.writeText,
    readText: mocks.readText,
    readHTML: () => '',
  },
}));

import {
  captureSelectedText,
  replaceSelectedText,
} from './clipboard-manager';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

describe('KDE Wayland clipboard integration', () => {
  let clipboardText: string;
  let selection: string;
  let copyEnabled: boolean;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('XDG_SESSION_TYPE', 'wayland');

    Object.defineProperty(process, 'platform', {
      value: 'linux',
      configurable: true,
    });

    clipboardText = '';
    copyEnabled = true;
    selection = 'Das ist ein schöne Haus.';

    mocks.readText.mockImplementation(() => clipboardText);

    mocks.writeText.mockImplementation((text: string) => {
      clipboardText = text;
    });

    mocks.run.mockImplementation(async (command, args) => {
      if (command === 'wl-paste') {
        return {
          stdout: args.includes('--primary')
            ? selection
            : clipboardText,
          stderr: '',
        };
      }

      if (command === 'ydotool' && args.includes('46:1') && copyEnabled) {
        clipboardText = selection;
      }

      return { stdout: '', stderr: '' };
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(process, 'platform', platform);
  });

  it('captures native Wayland primary selection', async () => {
    expect(await captureSelectedText()).toBe(selection);

    expect(mocks.run).toHaveBeenCalledWith(
      'wl-paste',
      ['--primary', '--no-newline'],
      { timeout: 2000 },
    );
  });

  it('rejects empty primary selection', async () => {
    selection = '';

    await expect(captureSelectedText())
      .rejects.toThrow('No Wayland selection captured');
  });

  it('pastes only after successful verification', async () => {
    const corrected = 'Das ist ein schönes Haus.';

    await replaceSelectedText(selection, corrected);

    expect(mocks.writeText).toHaveBeenLastCalledWith(corrected);

    expect(mocks.run).toHaveBeenCalledWith(
      'ydotool',
      ['key', '29:1', '47:1', '47:0', '29:0'],
      { timeout: 2000 },
    );
  });

  it('does not paste when the selection has changed', async () => {
    await expect(
      replaceSelectedText('Different text', 'Replacement'),
    ).rejects.toThrow('Replacement cancelled');

    const pasteCalls = mocks.run.mock.calls.filter(
      ([command, args]) =>
        command === 'ydotool' && args.includes('47:1'),
    );

    expect(pasteCalls).toHaveLength(0);
  });

  it('rejects stale primary selection and restores clipboard', async () => {
    clipboardText = 'Previous clipboard contents';
    copyEnabled = false;

    await expect(captureSelectedText())
      .rejects.toThrow('Replacement cancelled');

    expect(clipboardText).toBe('Previous clipboard contents');
  });

  it('does not paste when simulated copy fails', async () => {
    copyEnabled = false;

    await expect(
      replaceSelectedText(selection, 'Replacement'),
    ).rejects.toThrow('Replacement cancelled');

    const pasteCalls = mocks.run.mock.calls.filter(
      ([command, args]) =>
        command === 'ydotool' && args.includes('47:1'),
    );

    expect(pasteCalls).toHaveLength(0);
  });
});
