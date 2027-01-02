import { contrastBetween, hexToRgb } from './color-math.js';

/**
 * @param {string} name
 * @param {'light' | 'dark'} theme
 * @param {string} accentColor
 * @param {string} backgroundColor
 * @param {number} opacity
 * @param {boolean} frostedGlass
 */
function palette(name, theme, accentColor, backgroundColor, opacity, frostedGlass) {
  if (contrastBetween(hexToRgb(accentColor), hexToRgb(backgroundColor)) < 4.5) {
    throw new Error(`Insufficient palette contrast for ${name}`);
  }
  return Object.freeze({ name, theme, accentColor, backgroundColor, opacity, frostedGlass });
}

export const themePresets = Object.freeze([
  palette('Nord', 'dark', '#88C0D0', '#2E3440', 0.95, true),
  palette('Catppuccin Mocha', 'dark', '#CBA6F7', '#1E1E2E', 0.95, true),
  palette('Catppuccin Latte', 'light', '#8839EF', '#EFF1F5', 1, false),
  palette('Gruvbox', 'dark', '#FABD2F', '#282828', 1, false),
  palette('Solarized Dark', 'dark', '#2AA198', '#002B36', 1, false),
  palette('Tokyo Night', 'dark', '#7AA2F7', '#1A1B26', 0.95, true),
  palette('Rosé Pine', 'dark', '#EBBCBA', '#191724', 0.95, true),
  palette('Dracula', 'dark', '#FF79C6', '#282A36', 0.95, true),
]);
