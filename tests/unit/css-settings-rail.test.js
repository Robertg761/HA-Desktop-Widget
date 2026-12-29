const fs = require('fs');
const path = require('path');
const { setLocaleBootstrap, translateDocument } = require('../../src/i18n.js');
const { loadAppStylesheets, resolvedValue } = require('../helpers/css-cascade.js');

describe('Settings section names', () => {
  let modal, shell, rail, tab, label, tooltip;

  beforeAll(() => {
    loadAppStylesheets(document);
    document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
    modal = document.getElementById('settings-modal');
    modal.classList.remove('hidden');
    shell = modal.querySelector('.modal-content');
    rail = shell.querySelector('.modal-tabs');
    tab = rail.querySelector('.tab-link.active');
    label = tab.querySelector('.tab-link-label');
    tooltip = document.createElement('div');
    tooltip.className = 'tab-tooltip visible';
    shell.appendChild(tooltip);
  });

  afterEach(() => {
    setLocaleBootstrap({ activeLocale: 'en', messages: {} });
    translateDocument(rail);
    document.body.className = '';
    modal.classList.remove('settings-searching');
  });

  const at = (width) => ({ container: { width } });

  it.each([
    [500, 1],
    [891, 1],
    [900, 1.15],
    [900, 1.3],
    [900, 1.5],
  ])('keeps the compact rail and accessible names at %ipx and %sx zoom', (width, scale) => {
    document.body.classList.toggle('large-interface', scale > 1);
    const compact = at(width / scale);
    expect(resolvedValue(shell, 'grid-template', compact)).toMatch(/\/\s*52px minmax/);
    expect(resolvedValue(tab, 'justify-content', compact)).toBe('center');
    expect(resolvedValue(tab, 'min-height', compact)).toBe('40px');
    expect(resolvedValue(label, 'position', compact)).toBe('absolute');
    expect(resolvedValue(label, 'clip-path', compact)).toBe('inset(50%)');
    expect(resolvedValue(label, 'display', compact)).not.toBe('none');
    expect(resolvedValue(tooltip, 'display', compact)).not.toBe('none');
  });

  it.each([
    ['de', 'ltr'],
    ['ar', 'rtl'],
  ])('puts the translated %s labels beside their icons in reading order', (language, dir) => {
    const { messages } = require(`../../locale-packs/${language}.json`);
    setLocaleBootstrap({ activeLocale: language, messages });
    translateDocument(rail);
    expect(document.documentElement.dir).toBe(dir);
    const wide = at(900);
    const labels = rail.querySelectorAll('.tab-link-label');
    expect(labels).toHaveLength(6);
    for (const name of labels) {
      const panel = document.getElementById(name.closest('button').getAttribute('aria-controls'));
      const heading = panel.querySelector('.settings-page-title').dataset.i18n;
      expect(name.textContent).toBe(messages[heading]);
      expect(resolvedValue(name, 'clip-path', at(500))).toBe('inset(50%)');
      expect(resolvedValue(name, 'position', wide)).toBe('static');
      expect(resolvedValue(name, 'clip-path', wide)).toBe('none');
    }
    expect(resolvedValue(rail, 'flex-direction', wide)).toBe('column');
    expect(resolvedValue(tab, 'flex-direction', wide)).toBe('row');
    expect(resolvedValue(tab, 'justify-content', wide)).toBe('flex-start');
    expect(resolvedValue(tab, 'text-align', wide)).toBe('start');
    expect(resolvedValue(tab.querySelector('.tab-link-icon'), 'flex-shrink', wide)).toBe('0');
    expect(resolvedValue(label, 'display', wide)).not.toBe('none');
    expect(resolvedValue(label, 'min-width', wide)).toBe('0');
    expect(resolvedValue(label, 'width', wide)).toBe('auto');
    expect(resolvedValue(label, 'height', wide)).toBe('auto');
    expect(resolvedValue(label, 'white-space', wide)).toBe('normal');
    expect(resolvedValue(label, 'overflow-wrap', wide)).toBe('anywhere');
    expect(resolvedValue(tooltip, 'display', wide)).toBe('none');
  });

  it('leaves the full reading column and both 18px margins when the names first fit', () => {
    expect(resolvedValue(modal, 'container-type')).toBe('inline-size');
    // Even enlarged controls can have room on a sufficiently wide screen.
    document.body.className = 'large-interface';
    const room = at(680 + 2 * 18 + 176);
    expect(resolvedValue(shell, 'grid-template', room)).toMatch(/\/\s*176px minmax/);
    for (const selector of [
      '.settings-search-box',
      '#settings-search-results',
      '.tab-content.active',
    ]) {
      const item = shell.querySelector(selector);
      expect(resolvedValue(item, 'max-width', room)).toBe('680px');
      expect(resolvedValue(item, 'margin-inline', room)).toBe('auto');
    }
    expect(resolvedValue(shell.querySelector('#settings-search'), 'width', room)).toBe('100%');
  });

  it('highlights the selected section until search takes its place', () => {
    const wide = at(900);
    const icon = tab.querySelector('.tab-link-icon');
    expect(resolvedValue(label, 'color', wide)).toBe(resolvedValue(tab, '--text-primary', wide));
    expect(resolvedValue(icon, 'color', wide)).toBe(resolvedValue(tab, '--accent-text', wide));
    modal.classList.add('settings-searching');
    expect(resolvedValue(icon, 'filter', wide)).toBe('none');
    expect(resolvedValue(shell.querySelector('.settings-search-box'), 'position', wide)).toBe(
      'sticky'
    );
  });
});
