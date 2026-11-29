import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, coerceSettings } from '../src/core/settings';

test('coerceSettings returns defaults for an empty object', () => {
  assert.deepEqual(coerceSettings({}), DEFAULT_SETTINGS);
  assert.deepEqual(coerceSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(coerceSettings('broken'), DEFAULT_SETTINGS);
});

test('coerceSettings clamps numeric ranges', () => {
  const settings = coerceSettings({
    subtitleFontSize: 999,
    subtitleBackgroundOpacity: -2,
    subtitleBorderWidth: 12,
    seekSeconds: 30,
  });
  assert.equal(settings.subtitleFontSize, 48);
  assert.equal(settings.subtitleBackgroundOpacity, 0);
  assert.equal(settings.subtitleBorderWidth, 4);
  assert.equal(settings.seekSeconds, 30);
});

test('coerceSettings only accepts known colours and enum values', () => {
  const settings = coerceSettings({
    themeMode: 'neon',
    fontFamily: 'comic',
    primaryColor: 'red',
    accentColor: '#ABCDEF',
    seekSeconds: 20,
  });
  assert.equal(settings.themeMode, 'dark');
  assert.equal(settings.fontFamily, 'vazirmatn');
  assert.equal(settings.primaryColor, DEFAULT_SETTINGS.primaryColor);
  assert.equal(settings.accentColor, '#abcdef');
  assert.equal(settings.seekSeconds, 10, 'unknown seek steps fall back to 10s');
});

test('coerceSettings keeps booleans only when they are booleans', () => {
  const settings = coerceSettings({ subtitleEnabled: 'yes', autoplayNext: false, reduceMotion: 1 });
  assert.equal(settings.subtitleEnabled, DEFAULT_SETTINGS.subtitleEnabled);
  assert.equal(settings.autoplayNext, false);
  assert.equal(settings.reduceMotion, DEFAULT_SETTINGS.reduceMotion);
});

test('coerceSettings accepts every theme and font option', () => {
  for (const theme of ['dark', 'light', 'system'] as const) {
    assert.equal(coerceSettings({ themeMode: theme }).themeMode, theme);
  }
  assert.equal(coerceSettings({ fontFamily: 'system' }).fontFamily, 'system');
});
