const fs = require('fs');
const path = require('path');
const {
  cascadedDeclaration,
  loadAppStylesheets,
  resolvedValue,
} = require('../helpers/css-cascade.js');

const DEFAULT = { viewport: { width: 500, height: 600 } };
const NARROW = { viewport: { width: 340, height: 600 } };
const SHORT = { viewport: { width: 340, height: 400 } };
const MINIMUM = { viewport: { width: 320, height: 360 } };

function render(bodyClass, html) {
  document.body.className = bodyClass;
  document.body.innerHTML = html;
}

// What a dialog, a row or a tile must do so a long label, a narrow window or enlarged text cannot
// push something out of its box. Each case is one of the shared rules; the visual snapshot scenes
// named layout-* show them at the sizes and in the languages they were written for.
describe('shared layout rules for narrow windows and long labels', () => {
  beforeAll(() => {
    loadAppStylesheets(document);
  });

  afterEach(() => {
    document.body.className = '';
    document.body.innerHTML = '';
  });

  describe('dialogs', () => {
    const dialog = (modalClass = '', contentClass = '') => `
      <div class="modal ${modalClass}">
        <div class="modal-content ${contentClass}">
          <div class="modal-header"><h2>Title</h2><button class="close-btn"></button></div>
          <div class="modal-body"></div>
          <div class="modal-footer"></div>
        </div>
      </div>`;

    it('is a column capped at the window, with the body as the one scroller', () => {
      render('', dialog());
      const content = document.querySelector('.modal-content');
      expect(resolvedValue(content, 'display')).toBe('flex');
      expect(resolvedValue(content, 'flex-direction')).toBe('column');
      expect(resolvedValue(content, 'max-height')).toBe('calc(100dvh - 1.5rem)');
      const body = document.querySelector('.modal-body');
      expect(resolvedValue(body, 'flex')).toBe('1 1 auto');
      expect(resolvedValue(body, 'min-height')).toBe('0');
      expect(resolvedValue(body, 'overflow-y')).toBe('auto');
      // The 60vh cap made every dialog scroll in the default window.
      expect(resolvedValue(body, 'max-height')).toBeNull();
    });

    it('caps a dialog the same at every text size', () => {
      render('large-interface', dialog());
      expect(resolvedValue(document.querySelector('.modal-content'), 'max-height')).toBe(
        'calc(100dvh - 1.5rem)'
      );
      expect(resolvedValue(document.querySelector('.modal-content'), 'min-height')).toBe('0');
    });

    it.each([
      ['brightness-modal', 'brightness-modal-content'],
      ['climate-modal', 'climate-modal-content'],
      ['fan-modal', 'fan-modal-content'],
      ['cover-modal', 'cover-modal-content'],
    ])('lets the %s fill the same cap', (modalClass, contentClass) => {
      render('', dialog(modalClass, contentClass));
      const content = document.querySelector('.modal-content');
      expect(resolvedValue(content, 'max-height')).toBe('calc(100dvh - 1.5rem)');
      expect(resolvedValue(document.querySelector('.modal-body'), 'max-height')).toBeNull();
    });

    it('keeps a long title clear of the close button', () => {
      render('', dialog());
      const title = document.querySelector('.modal-header h2');
      expect(resolvedValue(title, 'min-width')).toBe('0');
      expect(resolvedValue(title, 'overflow-wrap')).toBe('anywhere');
      expect(resolvedValue(title, '-webkit-line-clamp')).toBe('2');
      expect(resolvedValue(document.querySelector('.modal-header'), 'gap')).not.toBeNull();
      expect(resolvedValue(document.querySelector('.modal-header .close-btn'), 'flex')).toBe(
        'none'
      );
    });

    it('keeps the alarm command and panel ID readable while leaving space for the code', () => {
      render('', dialog('alarm-code-modal'));
      const title = document.querySelector('.modal-header h2');
      expect(resolvedValue(title, '-webkit-line-clamp', SHORT)).toBe('unset');
      expect(resolvedValue(title, 'overflow-wrap', SHORT)).toBe('anywhere');
      expect(resolvedValue(title, 'overflow', SHORT)).toBe('auto');
      expect(resolvedValue(title, 'max-height', SHORT)).toBe('30dvh');
    });

    it('lets the confirmation shrink with a window narrower than it', () => {
      render('', dialog('', 'confirm-modal-content'));
      const content = document.querySelector('.modal-content');
      expect(resolvedValue(content, 'min-width')).not.toBe('320px');
      expect(resolvedValue(content, 'width')).toBe('min(400px, calc(100vw - 24px))');
    });

    it('wraps a long button label instead of cutting it off', () => {
      render('', `${dialog()}<button class="btn"></button>`);
      const inDialog = document.querySelector('.modal-footer');
      inDialog.innerHTML = '<button class="btn"></button>';
      expect(resolvedValue(inDialog.firstElementChild, 'white-space')).toBe('normal');
    });

    it('stacks a list dialog so only the list scrolls', () => {
      render(
        '',
        `<div class="modal"><div class="modal-content"><div class="modal-body">
          <div class="form-group"><input /></div>
          <div class="form-group"><div class="entity-selector-list"></div></div>
        </div></div></div>`
      );
      const body = document.querySelector('.modal-body');
      expect(resolvedValue(body, 'display')).toBe('flex');
      expect(resolvedValue(body, 'flex-direction')).toBe('column');
      const list = document.querySelector('.entity-selector-list');
      expect(resolvedValue(list, 'max-height')).toBe('none');
      expect(resolvedValue(list.parentElement, 'min-height')).toBe('0');
    });

    it('lets the alert rows in Settings scroll with the page', () => {
      render('', '<div id="settings-modal"><div class="inline-alerts-container"></div></div>');
      const list = document.querySelector('.inline-alerts-container');
      expect(resolvedValue(list, 'max-height')).toBeNull();
      expect(resolvedValue(list, 'overflow-y')).toBeNull();
    });

    it('leaves the lists inside Settings pages with their own cap', () => {
      render(
        '',
        `<div id="settings-modal" class="modal"><div class="modal-content"><div class="modal-body">
          <div class="tab-content"><div class="form-group"><div class="entity-selector-list"></div></div></div>
        </div></div></div>`
      );
      expect(resolvedValue(document.querySelector('.entity-selector-list'), 'max-height')).toBe(
        '400px'
      );
    });
  });

  describe('the header and the window', () => {
    it('lets the title shrink before the buttons leave the window', () => {
      render(
        '',
        '<div class="widget-header"><div class="drag-area"><span class="widget-title">T</span></div><div class="header-controls"></div></div>'
      );
      expect(resolvedValue(document.querySelector('.drag-area'), 'min-width')).toBe('0');
      expect(resolvedValue(document.querySelector('.widget-title'), 'min-width')).toBe('0');
      expect(resolvedValue(document.querySelector('.header-controls'), 'flex')).toBe('none');
    });
  });

  describe('Settings rows', () => {
    const row = `<div class="settings-group-body"><div class="form-group setting-row">
      <div class="setting-text"><label>Label</label></div><select></select></div>
      <div class="form-group setting-row setting-row-stacked"><div class="setting-text"></div></div></div>`;

    it('wraps a control under a label that would otherwise be squeezed', () => {
      render('', `<div id="settings-modal">${row}</div>`);
      const [plain, stacked] = document.querySelectorAll('.setting-row');
      expect(resolvedValue(plain, 'flex-wrap')).toBe('wrap');
      expect(resolvedValue(plain.querySelector('.setting-text'), 'flex')).toBe('1 1 9rem');
      expect(resolvedValue(plain.querySelector('select'), 'max-width')).toBe('100%');
      // A stacked row is a column, where the 9rem would be a height.
      expect(resolvedValue(stacked, 'flex-wrap')).toBe('nowrap');
      expect(resolvedValue(stacked.querySelector('.setting-text'), 'flex')).toBe('none');
    });

    it('stacks the colour cards when the pane is narrow, and keeps them in their borders', () => {
      render(
        '',
        '<div class="color-target-control"><button class="color-target-option"><span class="color-target-copy"><span class="color-target-name">Background</span></span></button></div>'
      );
      expect(
        resolvedValue(document.querySelector('.color-target-control'), 'grid-template-columns')
      ).toBe('repeat(auto-fit, minmax(min(150px, 100%), 1fr))');
      expect(resolvedValue(document.querySelector('.color-target-option'), 'min-width')).toBe('0');
      expect(resolvedValue(document.querySelector('.color-target-name'), 'overflow-wrap')).toBe(
        'anywhere'
      );
    });

    it('reserves the scrollbar gutter and caps the column so pages line up', () => {
      render(
        '',
        '<div id="settings-modal"><div class="modal-content"><div class="modal-body"><div class="tab-content"></div></div></div></div>'
      );
      const body = document.querySelector('.modal-body');
      expect(resolvedValue(body, 'scrollbar-gutter')).toBe('stable');
      const page = document.querySelector('.tab-content');
      expect(resolvedValue(page, 'max-width')).toBe('680px');
      expect(resolvedValue(page, 'margin-inline')).toBe('auto');
    });

    it('keeps the alert dialog fields the same width when an error makes its body scroll', () => {
      render(
        '',
        '<div id="alert-config-modal" class="modal"><div class="modal-content"><div class="modal-body"></div></div></div>'
      );
      const body = document.querySelector('.modal-body');
      // The rule every dialog body has: the 9px gutter is the end margin, at the inset a short
      // window gives a dialog body too, and the 12px one in forced colours, where the scrollbar is
      // wider.
      expect(resolvedValue(body, 'scrollbar-gutter')).toBe('stable');
      expect(resolvedValue(body, 'padding-inline-end')).toBe('calc(1rem - 9px)');
      expect(resolvedValue(body, 'padding-inline-end', SHORT)).toBe('calc(0.75rem - 9px)');
      expect(resolvedValue(body, 'scrollbar-gutter', { forcedColors: true })).toBe('stable');
      expect(resolvedValue(body, 'padding-inline-end', { forcedColors: true })).toBe(
        'calc(1rem - 12px)'
      );
    });

    it('lays hotkey rows out in two tiers with a clear button that keeps its place', () => {
      render(
        '',
        `<div class="hotkey-item"><span class="entity-name">Name</span>
          <div class="hotkey-input-container"><input class="hotkey-input" placeholder="None" />
          <button class="btn-clear-hotkey"></button></div></div>`
      );
      expect(resolvedValue(document.querySelector('.hotkey-item .entity-name'), 'flex')).toBe(
        '1 1 100%'
      );
      expect(
        resolvedValue(document.querySelector('.hotkey-item .entity-name'), '-webkit-line-clamp')
      ).toBe('2');
      expect(resolvedValue(document.querySelector('.hotkey-input-container'), 'flex-wrap')).toBe(
        'wrap'
      );
      // Hidden, not removed: removing it moved the row's controls as a hotkey was set.
      expect(resolvedValue(document.querySelector('.btn-clear-hotkey'), 'visibility')).toBe(
        'hidden'
      );
    });

    it('wraps list row actions under the name', () => {
      render('', '<div class="entity-item"><div class="entity-item-main"></div></div>');
      expect(resolvedValue(document.querySelector('.entity-item'), 'flex-wrap')).toBe('wrap');
      expect(resolvedValue(document.querySelector('.entity-item-main'), 'flex')).toBe('1 1 9rem');
    });
  });

  describe('tiles', () => {
    const tile = (extra = '') => `<div id="quick-controls"><div class="control-item ${extra}">
      <div class="control-icon"></div><div class="control-info"><div class="control-name">n</div><div class="control-state">s</div></div></div></div>`;

    it('shows the whole name in every density, wrapping long words, and keeps the state to one line', () => {
      render('', tile());
      const name = document.querySelector('.control-name');
      expect(resolvedValue(name, '-webkit-line-clamp')).toBeNull();
      expect(resolvedValue(name, 'overflow-wrap')).toBe('anywhere');
      expect(resolvedValue(document.querySelector('.control-item'), 'justify-content')).toBe(
        'safe center'
      );
      expect(resolvedValue(document.querySelector('.control-state'), 'white-space')).toBe('nowrap');
      render('density-compact', tile());
      expect(
        resolvedValue(document.querySelector('.control-name'), '-webkit-line-clamp')
      ).toBeNull();
    });

    it('does not clamp a comparison graph or media tile name', () => {
      render('', tile('media-player-entity'));
      expect(
        resolvedValue(document.querySelector('.control-name'), '-webkit-line-clamp')
      ).toBeNull();
    });

    it('keeps the name larger than the state line in a narrow window', () => {
      render('', tile());
      const name = document.querySelector('.control-name');
      const state = document.querySelector('.control-state');
      expect(resolvedValue(name, 'font-size', DEFAULT)).not.toBeNull();
      expect(resolvedValue(name, 'font-size', NARROW)).toBe(
        resolvedValue(name, 'font-size', DEFAULT)
      );
      expect(resolvedValue(state, 'font-size', NARROW)).toBe(
        resolvedValue(state, 'font-size', DEFAULT)
      );
    });

    it('stacks the cards in a tall, narrow window only at normal text size', () => {
      render('', '<div class="status-grid"></div>');
      const grid = document.querySelector('.status-grid');
      expect(resolvedValue(grid, 'grid-template-columns', NARROW)).toBe('1fr');
      expect(resolvedValue(grid, 'grid-template-columns', MINIMUM)).toBe('1fr 1fr');
      expect(resolvedValue(grid, 'grid-template-columns', SHORT)).toBe('1fr 1fr');
      render('large-interface', '<div class="status-grid"></div>');
      expect(
        resolvedValue(document.querySelector('.status-grid'), 'grid-template-columns', NARROW)
      ).toBe('1fr 1fr');
    });

    // The divider between the two cards follows how they sit: a vertical line while side by side,
    // a line along the top of the second card once they stack.
    it('draws the divider where the hero cards meet', () => {
      const cards =
        '<div class="status-grid"><div class="status-card weather-card"></div><div class="status-card time-card"></div></div>';
      const divider = (viewport) =>
        resolvedValue(document.querySelector('.time-card'), 'box-shadow', { viewport });
      // The side of the hairline is a multiplier, 1 in a left-to-right page and -1 in the other.
      const vertical = /^inset calc\(1px \* 1\) 0 0 /;
      const horizontal = /^inset calc\(0px \* 1\) 1px 0 /;
      const stacked = { width: 280, height: 600 };

      render('', cards);
      expect(divider(DEFAULT.viewport)).toMatch(vertical);
      expect(divider(MINIMUM.viewport)).toMatch(vertical);
      expect(divider(NARROW.viewport)).toMatch(horizontal);
      expect(divider(stacked)).toMatch(horizontal);
      // Enlarged text turns the 500px window into 333-385 CSS px and keeps the cards side by side.
      render('large-interface', cards);
      expect(divider(NARROW.viewport)).toMatch(vertical);
      expect(divider({ width: 333, height: 400 })).toMatch(vertical);
      expect(divider(stacked)).toMatch(horizontal);
    });

    it('gives the media tile the padding and gap it has at the default size when narrow', () => {
      render('', '<div class="media-tile"></div>');
      const media = document.querySelector('.media-tile');
      expect(resolvedValue(media, 'padding', DEFAULT)).not.toBeNull();
      expect(resolvedValue(media, 'padding', NARROW)).toBe(
        resolvedValue(media, 'padding', DEFAULT)
      );
    });

    // Never narrower than its times, so h:mm:ss fits; above that the bar takes what the title
    // leaves, since a column sized to its times alone left a 36px stub of a bar in the default
    // window. The title takes what it needs up to 37% of the row, so a long one keeps about 140px.
    it('keeps the seek column at least as wide as its times, and gives the bar the rest of the row', () => {
      render(
        '',
        `<div class="media-tile-content"><button class="media-tile-info"></button>
          <div class="media-tile-seek" data-empty="false"></div></div>`
      );
      const content = document.querySelector('.media-tile-content');
      expect(resolvedValue(content, 'grid-template-columns', DEFAULT)).toBe(
        'fit-content(37%) minmax(min-content, 1fr) auto'
      );
      expect(resolvedValue(content, 'grid-template-columns', NARROW)).toBe('minmax(0, 1fr)');
      expect(
        resolvedValue(content, 'grid-template-columns', { viewport: { width: 900, height: 700 } })
      ).toBe('minmax(0, 1fr) minmax(min-content, 200px) auto');
      // A title cut off by its ellipsis never holds the column open at its full length.
      expect(resolvedValue(document.querySelector('.media-tile-info'), 'min-width')).toBe('0');
    });

    // A stream, a TV input or an idle player has no length: its seek row is hidden. Kept at the width
    // of its hidden times, its column left about 130px blank beside the station's or the
    // programme's name cut short, so the title takes it.
    it('gives the title the column of a hidden seek row, at every one-row width', () => {
      render(
        '',
        `<div class="media-tile-content"><button class="media-tile-info"></button>
          <div class="media-tile-seek" data-empty="true"></div>
          <div class="media-tile-controls"></div></div>`
      );
      const content = document.querySelector('.media-tile-content');
      const seek = document.querySelector('.media-tile-seek');
      const controls = document.querySelector('.media-tile-controls');
      for (const viewport of [DEFAULT.viewport, { width: 900, height: 700 }]) {
        expect(resolvedValue(content, 'grid-template-columns', { viewport })).toBe(
          'minmax(0, 1fr) auto'
        );
        expect(resolvedValue(seek, 'display', { viewport })).toBe('none');
        expect(resolvedValue(controls, 'grid-column', { viewport })).toBe('2');
      }
      // The narrow layouts put the row on a line of its own, which keeps its place.
      expect(resolvedValue(content, 'grid-template-columns', NARROW)).toBe('minmax(0, 1fr)');
      expect(
        resolvedValue(content, 'grid-template-columns', { viewport: { width: 400, height: 600 } })
      ).toBe('minmax(0, 1fr) auto');
      expect(resolvedValue(seek, 'display', NARROW) ?? 'flex').toBe('flex');
      expect(resolvedValue(seek, 'visibility', NARROW)).toBe('hidden');
    });

    // Two h:mm:ss times left the bar between them a 36px stub beside the title in the default
    // window, and any more for the bar cut the title shorter. Below 640px the seek row goes under
    // the title, as in the narrow layouts; from 640px it has room beside it.
    it('puts the seek row of a film past an hour under its title in the default window', () => {
      render(
        '',
        `<div class="media-tile-content"><button class="media-tile-info"></button>
          <div class="media-tile-seek" data-empty="false" data-long-times="true"></div>
          <div class="media-tile-controls"></div></div>`
      );
      const content = document.querySelector('.media-tile-content');
      const part = (selector, property, options) =>
        resolvedValue(document.querySelector(selector), property, options);
      for (const viewport of [DEFAULT.viewport, { width: 430, height: 600 }]) {
        const options = { viewport };
        expect(resolvedValue(content, 'grid-template-columns', options)).toBe(
          'minmax(0, 1fr) auto'
        );
        expect(part('.media-tile-info', 'grid-column', options)).toBe('1 / -1');
        expect(part('.media-tile-seek', 'grid-column', options)).toBe('1');
        expect(part('.media-tile-controls', 'grid-column', options)).toBe('2');
        expect(part('.media-tile-controls', 'grid-row', options)).toBe('2');
      }
      expect(
        resolvedValue(content, 'grid-template-columns', { viewport: { width: 900, height: 700 } })
      ).toBe('minmax(0, 1fr) minmax(min-content, 200px) auto');
      // A song keeps the one row.
      document.querySelector('.media-tile-seek').dataset.longTimes = 'false';
      expect(resolvedValue(content, 'grid-template-columns', DEFAULT)).toBe(
        'fit-content(37%) minmax(min-content, 1fr) auto'
      );
    });

    it('draws the seek times at their own width', () => {
      render('', '<div class="media-tile-seek"><span class="media-tile-time">1:12:30</span></div>');
      const time = document.querySelector('.media-tile-time');
      expect(resolvedValue(time, 'flex')).toBe('none');
      expect(resolvedValue(time, 'white-space')).toBe('nowrap');
      expect(resolvedValue(document.querySelector('.media-tile-seek'), 'max-width')).toBeNull();
    });
  });

  describe('the dashboard at 320 by 360', () => {
    const dashboard = new DOMParser()
      .parseFromString(
        fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8'),
        'text/html'
      )
      .querySelector('.widget-content').outerHTML;
    const style = (selector, property, options = MINIMUM) =>
      resolvedValue(document.querySelector(selector), property, options);

    beforeEach(() => {
      render('', dashboard);
      document.getElementById('media-tile').style.display = 'grid';
    });

    it('limits the compact layout to windows that are both short and narrow', () => {
      const atLimit = { viewport: { width: 420, height: 460 } };
      const taller = { viewport: { width: 420, height: 461 } };
      const wider = { viewport: { width: 421, height: 360 } };
      expect(style('.status-grid', 'grid-template-columns', atLimit)).toBe('1fr 1fr');
      expect(style('.media-tile-controls', 'grid-row', atLimit)).toBe('1');
      expect(style('.status-grid', 'grid-template-columns', taller)).toBe('1fr');
      expect(style('.media-tile-controls', 'grid-row', taller)).toBe('2');
      expect(style('.media-tile-controls', 'grid-column', wider)).toBe('3');
    });

    it('uses the width under the weather icon for both readings and lets a long date wrap', () => {
      expect(style('.weather-card', 'display')).toBe('grid');
      expect(style('.weather-card', 'padding')).toBe('6px 0.5rem');
      expect(style('.weather-content', 'display')).toBe('contents');
      // Without a weather source the icon is empty and hidden. Centre the placeholders too.
      expect(style('.weather-main', 'grid-column')).toBe('1 / -1');
      document.querySelector('.weather-icon').innerHTML = '<svg></svg>';
      expect(style('.weather-main', 'grid-column')).toBeNull();
      expect(style('.weather-details', 'grid-column')).toBe('1 / -1');
      expect(style('.weather-details', 'flex-wrap')).toBe('wrap');
      expect(style('.weather-detail', 'white-space')).toBe('nowrap');
      expect(style('.time-content', 'max-width')).toBe('100%');
      expect(style('.time-content', 'margin-inline')).toBe('0');
      expect(style('.time-content', 'height')).toBe('auto');
      expect(style('.date-display', 'overflow-wrap')).toBe('break-word');
      for (const card of ['.weather-card', '.time-card']) {
        expect(style(card, 'min-height')).toBe('0');
        expect(style(card, 'min-height', DEFAULT)).toBe('104px');
      }
    });

    it('keeps the divider beside a focused second card in RTL and in forced colours', () => {
      document.querySelector('.widget-content').dir = 'rtl';
      document.querySelector('.time-card').setAttribute('data-focus-visible', '');
      expect(style('.time-card', 'box-shadow')).toMatch(/^inset calc\(1px \* -1\) 0 0 /);
      expect(style('.time-card', 'outline-offset')).toBe('-4px');
      const forced = { ...MINIMUM, forcedColors: true };
      expect(style('.time-card', 'border-inline-start', forced)).toBe('1px solid CanvasText');
      expect(style('.time-card', 'border-block-start', forced)).toBe('0 solid CanvasText');
      expect(style('.time-card', 'border-block-start', { ...NARROW, forcedColors: true })).toBe(
        '1px solid CanvasText'
      );
    });

    it('gives one chosen card the full width without reserving the tall 160px minimum', () => {
      const grid = document.querySelector('.status-grid');
      grid.classList.add('single-card');
      document.getElementById('weather-card').className = 'status-card primary-card-hidden';
      expect(style('.status-grid', 'grid-template-columns')).toBe('1fr');
      expect(style('.status-grid', 'margin-bottom')).toBe('6px');
      expect(style('.primary-card-hidden', 'display')).toBe('none');
      expect(style('.time-card', 'min-height')).toBe('0');
      expect(style('.time-card', 'padding')).toBe('6px 0.5rem');

      const card = document.getElementById('time-card');
      card.className = 'status-card primary-entity-card';
      card.innerHTML = '<button class="control-item">Desk lamp</button>';
      expect(style('.primary-entity-card', 'padding')).toBe('0');
      expect(style('.control-item', 'min-height')).toBe('72px');
      expect(style('.control-item', 'min-height', NARROW)).toBe('160px');
      grid.className = 'status-grid primary-cards-hidden';
      expect(style('.status-grid', 'display')).toBe('none');
    });

    it.each([
      ['playing', 'ltr', 'false'],
      ['paused', 'rtl', 'true'],
    ])(
      'keeps the %s player controls beside the track and the timeline below in %s',
      (state, dir, longTimes) => {
        document.querySelector('.widget-content').dir = dir;
        document.getElementById('media-tile-play').classList.toggle('playing', state === 'playing');
        const seek = document.querySelector('.media-tile-seek');
        seek.dataset.empty = 'false';
        seek.dataset.longTimes = longTimes;
        expect(style('.media-tile-content', 'grid-template-columns')).toBe('minmax(0, 1fr) auto');
        expect(style('.media-tile-info', 'grid-column')).toBe('1');
        expect(style('.media-tile-info', 'min-width')).toBe('0');
        expect(style('.media-tile-controls', 'grid-column')).toBe('2');
        expect(style('.media-tile-controls', 'grid-row')).toBe('1');
        expect(style('.media-tile-seek', 'display')).toBe('flex');
        expect(style('.media-tile-seek', 'grid-column')).toBe('1 / -1');
        expect(style('.media-tile-seek', 'grid-row')).toBe('2');
        if (dir === 'rtl') {
          expect(style('.media-tile-controls', 'direction')).toBe('ltr');
          expect(style('.media-tile-seek', 'direction')).toBe('ltr');
        }
        for (const button of ['#media-tile-prev', '#media-tile-play', '#media-tile-next']) {
          expect(style(button, 'width')).toBe(style(button, 'width', NARROW));
          expect(style(button, 'height')).toBe(style(button, 'height', NARROW));
          expect(style(button, 'min-height', { ...MINIMUM, pointer: 'coarse' })).toBe('44px');
        }
        seek.dataset.empty = 'true';
        expect(style('.media-tile-seek', 'display')).toBe('none');
      }
    );

    it('puts the empty page actions before the variable-length copy, leaving connection panels alone', () => {
      document.querySelector('.widget-content').insertAdjacentHTML(
        'beforeend',
        `
        <div class="widget-state-panel widget-state-empty">
          <h3 class="widget-state-title">This page is empty</h3>
          <p class="widget-state-copy"></p><div class="widget-state-details"></div>
          <div class="widget-state-actions"><button class="btn">Fill this page</button>
            <button class="btn">Add entities</button></div>
        </div>`
      );
      expect(style('.controls-section', 'margin-bottom')).toBe('0');
      expect(style('.widget-state-empty', 'display')).toBe('grid');
      expect(style('.widget-state-actions', 'grid-row')).toBe('2');
      expect(style('.widget-state-actions', 'flex-wrap')).toBe('nowrap');
      expect(style('.widget-state-actions .btn', 'white-space')).toBe('normal');
      expect(style('.widget-state-copy', 'overflow-wrap')).toBe('anywhere');
      expect(style('.widget-state-actions', 'grid-row', NARROW)).toBeNull();
      document.querySelector('.widget-state-panel').className =
        'widget-state-panel widget-state-error';
      expect(style('.widget-state-actions', 'grid-row')).toBeNull();
      expect(style('.controls-section', 'margin-bottom')).toBe('16px');
    });
  });

  describe('the connection panel and the dimmed tiles', () => {
    it('keeps a gap under the panel only where tiles follow it', () => {
      render(
        '',
        '<div class="widget-content"><div class="widget-state-panel" id="above"></div><div class="controls-section"></div></div>'
      );
      const above = document.getElementById('above');
      expect(resolvedValue(above, 'margin-bottom')).not.toBeNull();
      document.querySelector('.controls-section').remove();
      expect(resolvedValue(above, 'margin-bottom')).toBeNull();
      expect(resolvedValue(above, 'margin')).toBe('0');
    });

    it('dims what Home Assistant said, and leaves the computer clock lit', () => {
      render(
        'ha-offline',
        `<div class="weather-card"></div><div class="time-card"></div><div class="media-tile"></div>
        <div id="quick-controls"><div class="control-item"></div></div>`
      );
      for (const selector of ['.weather-card', '.media-tile', '.control-item']) {
        expect(resolvedValue(document.querySelector(selector), 'opacity')).toBe('0.55');
      }
      expect(resolvedValue(document.querySelector('.time-card'), 'opacity')).toBeNull();
    });
  });

  describe('toasts, the palette and pop-ups', () => {
    it('spans the window so a toast can be as wide as it wants', () => {
      render('', '<div class="toast-container"><div class="toast"></div></div>');
      const container = document.querySelector('.toast-container');
      expect(resolvedValue(container, 'left')).toBe('0');
      expect(resolvedValue(container, 'right')).toBe('0');
      expect(resolvedValue(container, 'transform')).toBeNull();
      expect(resolvedValue(document.querySelector('.toast'), 'max-width')).toBe('min(420px, 100%)');
    });

    it('gives a palette name a floor and lets the type pill give way', () => {
      render(
        '',
        '<button class="command-palette-result"><span class="command-palette-result-domain"></span></button>'
      );
      expect(
        resolvedValue(document.querySelector('.command-palette-result'), 'grid-template-columns')
      ).toBe('30px minmax(140px, 1fr) minmax(0, auto)');
      const pill = document.querySelector('.command-palette-result-domain');
      expect(resolvedValue(pill, 'flex')).toBe('0 1 auto');
      expect(resolvedValue(pill, 'display', DEFAULT)).toBeNull();
      expect(resolvedValue(pill, 'display', { viewport: { width: 400, height: 600 } })).toBe(
        'none'
      );
    });

    it('shrinks the Command and Page pills to a glyph in a narrow window, where they mark the row', () => {
      // A command row has its entity's icon, so without the pill "Arm Home alarm away" looked like
      // the alarm itself; kept as a word, it cut the names off where the commands differ.
      render(
        '',
        `<button class="command-palette-result"><span class="command-palette-result-domain is-row-kind"
          ><span class="command-palette-result-kind-icon"></span
          ><span class="command-palette-result-kind-label">Command</span></span></button>`
      );
      const pill = document.querySelector('.command-palette-result-domain');
      const glyph = document.querySelector('.command-palette-result-kind-icon');
      const label = document.querySelector('.command-palette-result-kind-label');
      for (const narrow of [NARROW, { viewport: { width: 400, height: 600 } }]) {
        expect(resolvedValue(pill, 'display', narrow)).toBe('grid');
        expect(resolvedValue(pill, 'flex', narrow)).toBe('none');
        expect(resolvedValue(glyph, 'display', narrow)).toBe('grid');
        // Out of sight, not out of the row's accessible name.
        expect(resolvedValue(label, 'display', narrow)).toBeNull();
        expect(resolvedValue(label, 'clip-path', narrow)).toBe('inset(50%)');
        expect(resolvedValue(label, 'position', narrow)).toBe('absolute');
      }
      // The word, without the glyph, at the default size.
      expect(resolvedValue(glyph, 'display', DEFAULT)).toBe('none');
      expect(resolvedValue(label, 'clip-path', DEFAULT)).toBeNull();
    });

    it('keeps the palette rows the same width whether or not the list scrolls', () => {
      render('', '<div class="command-palette-results"></div>');
      const results = document.querySelector('.command-palette-results');
      // The gutter is reserved, and it is the end margin: the start margin matches it.
      expect(resolvedValue(results, 'scrollbar-gutter')).toBe('stable');
      expect(resolvedValue(results, 'padding')).toBe('6px 0');
      expect(resolvedValue(results, 'padding-inline-start')).toBe('9px');
      expect(resolvedValue(results, 'padding-inline-end')).toBe('max(0px, calc(9px - 9px))');
    });

    // Forced colours draws a scrollbar wider than the 9px gutter. The page and the palette list
    // reserved room for it two ways there (no gutter and the page's margins for one, narrower 6px
    // margins for the other). One rule now drops the gutter for both, and each keeps its margins.
    it.each([
      ['the page', 'widget-content', '14px'],
      ['the command palette', 'command-palette-results', '9px'],
    ])('holds no gutter for %s in forced colours, and keeps its margins', (_, name, margin) => {
      render('', `<div class="${name}"></div>`);
      const scroller = document.querySelector(`.${name}`);
      const forced = { forcedColors: true };
      expect(resolvedValue(scroller, 'scrollbar-gutter', forced)).toBe('auto');
      expect(resolvedValue(scroller, 'padding-inline-end', forced)).toBe(
        `max(0px, calc(${margin} - 0px))`
      );
      expect(cascadedDeclaration(scroller, '--content-gutter', forced)).toMatchObject({
        selector: ':is(.widget-content, .command-palette-results)',
        value: '0px',
      });
    });

    it('keeps the climate target on one line, under the current reading when it must', () => {
      render(
        '',
        '<div class="climate-temp-display is-range"><div class="climate-current-temp"></div><div class="climate-target-temp"><div class="climate-temp-value-large"></div></div></div>'
      );
      expect(
        resolvedValue(document.querySelector('.climate-temp-value-large'), 'white-space')
      ).toBe('nowrap');
      const display = document.querySelector('.climate-temp-display');
      expect(resolvedValue(display, 'display')).toBe('flex');
      expect(resolvedValue(display, 'flex-wrap')).toBe('wrap');
      // The range asks for 11rem beside the current reading, so a card without it wraps the range
      // below at the full width instead of shrinking the target to the smaller figure.
      expect(resolvedValue(document.querySelector('.climate-target-temp'), 'flex')).toBe(
        '3 1 11rem'
      );
      expect(resolvedValue(document.querySelector('.climate-current-temp'), 'flex')).toBe(
        '1 1 auto'
      );
    });

    it('keeps the colour picker its size beside the swatches', () => {
      render('', '<input class="light-color-picker" />');
      expect(resolvedValue(document.querySelector('.light-color-picker'), 'flex')).toBe('0 0 32px');
    });

    it('lets a long date use a little of the card padding before it wraps', () => {
      render('', '<div class="status-card time-card"><div class="time-content"></div></div>');
      const content = document.querySelector('.time-content');
      expect(resolvedValue(content, 'min-width')).toBe('0');
      expect(resolvedValue(content, 'max-width')).toBe('calc(100% + 16px)');
      expect(resolvedValue(content, 'margin-inline')).toBe('-8px');
    });

    it('sizes the clock to its card instead of ending it with an ellipsis', () => {
      render('', '<div class="status-card time-card"><div class="time-display"></div></div>');
      expect(resolvedValue(document.querySelector('.time-card'), 'container-type')).toBe(
        'inline-size'
      );
      expect(resolvedValue(document.querySelector('.time-display'), 'font-size')).toContain('cqi');
    });
  });

  describe('main.js', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

    it('opens the main window with a minimum size that follows the text size', () => {
      expect(main).toMatch(/minWidth: minimumSize\.width,\s*minHeight: minimumSize\.height,/);
      expect(main).toMatch(/previousConfig\?\.ui\?\.scale !== nextConfig\?\.ui\?\.scale/);
      expect(main).toContain('mainWindow.setMinimumSize(minimumSize.width, minimumSize.height)');
    });
  });
});
