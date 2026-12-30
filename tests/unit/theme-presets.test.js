const { themePresets } = require('../../src/theme-presets.js');
const { contrastBetween, hexToRgb } = require('../../src/color-math.js');
const { encodeThemeCode, decodeThemeCode } = require('../../src/theme-code.cjs');

test.each(themePresets)(
  '$name clears 4.5:1 and round-trips without metadata',
  ({ name, ...theme }) => {
    expect(name).toBeTruthy();
    expect(
      contrastBetween(hexToRgb(theme.accentColor), hexToRgb(theme.backgroundColor))
    ).toBeGreaterThanOrEqual(4.5);
    const code = encodeThemeCode({ ...theme, token: 'secret', name, ui: { highContrast: true } });
    expect(code).not.toContain('secret');
    expect(decodeThemeCode(code)).toEqual(theme);
  }
);

test.each([0.5, 0.5 + 38 / 198, 1])(
  'preserves opacity %s and an untinted background',
  (opacity) => {
    const theme = {
      theme: 'auto',
      accentColor: '#ABCDEF',
      backgroundColor: 'original',
      opacity,
      frostedGlass: false,
    };
    expect(decodeThemeCode('  ' + encodeThemeCode(theme) + '\n')).toEqual(theme);
  }
);

const valid = 'hadw-theme:v1:dark:88C0D0:2E3440:0.95:1';
test.each([
  null,
  {},
  1,
  '',
  ' '.repeat(129) + valid,
  valid + ':token',
  valid + '\0',
  valid.replace('v1', 'v2'),
  valid.replace('dark', '__proto__'),
  valid.replace('88C0D0', '<script>'),
  valid.replace('2E3440', 'url(x)'),
  valid.slice(0, -1) + 'true',
  '{"__proto__":{"polluted":true}}',
])('rejects malformed or untrusted input %p', (value) => {
  expect(decodeThemeCode(value)).toBeNull();
});

test.each([0.499, 1.01, -1, NaN, Infinity, '0.9', null])('rejects unsafe opacity %p', (opacity) => {
  expect(encodeThemeCode({ ...themePresets[0], opacity })).toBeNull();
  if (typeof opacity !== 'string')
    expect(decodeThemeCode(valid.replace('0.95', String(opacity)))).toBeNull();
});
