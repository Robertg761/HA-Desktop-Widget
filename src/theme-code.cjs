// A fixed grammar keeps clipboard data out of config. "original" means an untinted
// background, which is different from using the original blue as a custom tint.
const FORMAT =
  /^hadw-theme:v1:(auto|light|dark):([\da-fA-F]{6}):(original|[\da-fA-F]{6}):(0\.[5-9]\d{0,16}|1):([01])$/;

/**
 * @param {unknown} text
 */
function decodeThemeCode(text) {
  if (typeof text !== 'string' || text.length > 128) return null;
  const match = FORMAT.exec(text.trim());
  if (!match) return null;
  const [, theme, accent, background, opacity, glass] = match;
  return {
    theme,
    accentColor: '#' + accent.toUpperCase(),
    backgroundColor: background === 'original' ? background : '#' + background.toUpperCase(),
    opacity: Number(opacity),
    frostedGlass: glass === '1',
  };
}

/**
 * @param {NonNullable<ReturnType<typeof decodeThemeCode>>} colors
 * @returns {string | null}
 */
function encodeThemeCode({ theme, accentColor, backgroundColor, opacity, frostedGlass }) {
  const validColor = (value) => typeof value === 'string' && /^#[\da-fA-F]{6}$/.test(value);
  if (
    !['auto', 'light', 'dark'].includes(theme) ||
    !validColor(accentColor) ||
    !(backgroundColor === 'original' || validColor(backgroundColor)) ||
    !Number.isFinite(opacity) ||
    opacity < 0.5 ||
    opacity > 1 ||
    typeof frostedGlass !== 'boolean'
  )
    return null;
  const background = backgroundColor === 'original' ? backgroundColor : backgroundColor.slice(1);
  return `hadw-theme:v1:${theme}:${accentColor.slice(1)}:${background}:${opacity}:${Number(frostedGlass)}`;
}

module.exports = { encodeThemeCode, decodeThemeCode };
