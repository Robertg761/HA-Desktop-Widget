import { openDialog, closeDialog, renderKeepingFocus, showToast, showConfirm } from '../dialogs.js';
import { t } from '../i18n.js';
import { formatPercent } from '../format.js';
import { createLineIcon } from '../entity-icons.js';
import state from '../state.js';
import { action, el, heading, note } from './controls.js';
import { fromCorners, rectangle, roomKey, translate, validOutline } from './geometry.js';
import { viewStore } from './home-view.js';
import { draftStore } from './drafts.js';
import { projectStore, replaceRoom } from './project.js';
import { captureSetup, checklist, manageHome, videoCopy } from './setup.js';
import { starterSetup } from './starter.js';
import { dashboard } from './dashboard.js';
import { homeControls } from './live.js';
import { placeDevices } from './placement.js';
import { enginePanel } from './install.js';
import { createViewer } from './viewer.js';
import { editRoom } from './editor.js';
import { pairPhone } from './pair.js';
import { extractFrames, openVideo, MAX_FILE_SIZE } from './video.js';

function message(error) {
  switch (error) {
    case 'unavailable':
      return t(
        'Install video matching on this computer, mark floor corners with a phone, or draw the room.'
      );
    case 'length':
      return t('Choose a clip between 2 seconds and 2 minutes.');
    case 'size':
      return t('Choose a smaller video, up to 512 MB.');
    case 'dark':
      return t('Too dark. Turn on a light.');
    case 'glare':
      return t('Too bright. Turn away from glare.');
    case 'detail':
      return t('Include a textured edge, a frame or furniture.');
    case 'coverage':
      return t(
        'Too few matching views. Move sideways slowly and keep the floor and nearby objects in successive frames.'
      );
    case 'engine':
    case 'busy':
    case 'canceled':
      return t('Could not finish matching views. Try a shorter clip.');
    default:
      return t('Could not read this video. Try an H.264 MP4 or a WebM file.');
  }
}

function sampleHome() {
  const rooms = [
    {
      points: [
        [0, 0],
        [4, 0],
        [4, 2.9],
        [2.3, 2.9],
        [2.3, 4.7],
        [0, 4.7],
      ],
      height: 2.4,
    },
    { points: translate(rectangle(2.8, 2.9), 4.1, 0), height: 2.4 },
    { points: translate(rectangle(4.5, 1.7), 2.4, 3), height: 2.4 },
  ];
  const { element } = createViewer({ rooms, example: true });
  return el('div', 'hs-viewport hs-example', element, el('span', 'hs-caption', t('Example')));
}

export function openHome(options) {
  const { api, session } = options;
  if (document.getElementById('home-scan')) return;
  const key = roomKey(state.CONFIG);
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    // A restricted profile can still review a scan or import a copy.
  }
  const store = projectStore(storage, key);
  const drafts = draftStore(storage, key);
  const preferences = viewStore(storage, key);
  const downloaded = new WeakSet();
  const transient = (file) => !!file && !(file instanceof File) && !downloaded.has(file);
  function videoSaved(file) {
    downloaded.add(file);
    warnVideo = false;
  }
  let warnVideo = false,
    draftProblem = false;
  function autosave(kind, index, value) {
    try {
      if (roomKey(state.CONFIG) !== key || !store.unchanged()) throw new Error('changed');
      drafts.save(project, kind, index, value);
      draftProblem = false;
    } catch {
      if (!draftProblem)
        showToast(t('Could not save the draft. Keep this window open until you save.'), 'error');
      draftProblem = true;
    }
  }
  function discard(kind, index) {
    try {
      drafts.discard(kind, index);
    } catch {
      showToast(t('Could not remove the draft.'), 'error');
    }
  }
  function resetLocal() {
    try {
      drafts.clear();
      preferences.clear();
    } catch {
      /* Opening the home still works with restricted storage. */
    }
  }
  let project = store.load();
  const read = () => project;
  const live = homeControls(options, key, read);
  if (options.openSettings)
    live.settings = async () => {
      await dismiss();
      options.openSettings();
    };
  let selected = preferences.initial(project.rooms),
    page;
  const title = el('h2', '', createLineIcon('box'), t('3D Home'));
  if (state.CONFIG?.developmentDemo?.homeScan) title.append(el('span', 'hs-demo', t('Demo')));
  const close = el('button', 'close-btn', createLineIcon('x'));
  close.type = 'button';
  close.setAttribute('aria-label', t('Close'));
  const header = el('div', 'modal-header', title, close);
  const body = el('div', 'modal-body hs-stack');
  const footer = el('div', 'modal-footer hs-footer');
  const content = el('div', 'modal-content hs-content', header, body, footer);
  const modal = el('div', 'modal hidden', content);
  modal.id = 'home-scan';
  document.body.append(modal);

  function confirmLoss(callback) {
    if (!warnVideo && !draftProblem) return callback();
    const current = page;
    return showConfirm(
      t('Leave this edit?'),
      draftProblem
        ? t('The draft could not be saved. Leaving will discard your unsaved changes.')
        : t('The video is only in this window. Download it before leaving to keep a copy.'),
      { confirmText: t('Leave') }
    ).then((ok) => {
      if (ok && current === page && !current.signal.aborted) return callback();
    });
  }
  function dismiss() {
    // Escape can arrive before the focused number field emits change.
    if (modal.contains(document.activeElement) && document.activeElement?.type === 'number')
      document.activeElement.blur();
    return confirmLoss(closeHome);
  }
  function closeHome() {
    page.abort();
    return closeDialog(modal, { remove: true });
  }
  close.addEventListener('click', dismiss);
  function currentHome(signal) {
    if (signal.aborted) return false;
    if (roomKey(state.CONFIG) === key) return true;
    closeHome();
    return false;
  }
  function watch(signal, refresh, changes) {
    const update = () => {
      if (currentHome(signal)) refresh?.();
    };
    const stops = [
      session?.on?.('snapshot', update),
      session?.on?.('registries-updated', update),
      changes &&
        session?.subscribe?.((batch) => {
          if (currentHome(signal)) changes(batch);
        }),
    ];
    window.addEventListener('ha-connection-change', update, { signal });
    signal.addEventListener('abort', () => stops.forEach((stop) => stop?.()), { once: true });
  }
  function screen(render) {
    if (page && !currentHome(page.signal)) return;
    page?.abort();
    page = new AbortController();
    draftProblem = warnVideo = false;
    renderKeepingFocus(
      content,
      () => {
        body.replaceChildren();
        footer.replaceChildren();
        body.scrollTop = 0;
        const { signal } = page;
        let refresh, changes;
        render({
          api,
          body,
          footer,
          signal,
          project,
          read,
          write,
          live,
          watch: (onRefresh, onChanges) => {
            refresh = onRefresh;
            changes = onChanges;
          },
          engine: (container, detailed, onReady) =>
            enginePanel({ api, signal, container, detailed, onReady }),
        });
        if (signal.aborted) return;
        // Pairing, video processing and backup screens have no live sensors
        // but must still stop when the widget switches to another home.
        watch(signal, refresh, changes);
        if (store.damaged())
          body.prepend(
            el(
              'p',
              'hs-warning',
              t('This home could not be read. Restore a backup in Manage home to continue.')
            )
          );
        footer.hidden = !footer.hasChildNodes();
      },
      {
        fallback: () =>
          body.querySelector('#hs-start, button:not([hidden]), input:not([hidden])') ||
          footer.querySelector('button:not([hidden])'),
      }
    );
  }
  function write(value, replace = false) {
    try {
      if (roomKey(state.CONFIG) !== key) throw new Error('changed');
      project = store.write(value, replace);
      if (replace) resetLocal();
      return true;
    } catch (error) {
      showToast(
        error.message === 'changed'
          ? t('This home has changed. Close and reopen 3D Home before saving.')
          : t('Could not save this room on this computer.'),
        'error'
      );
      return false;
    }
  }
  function recover() {
    if (store.damaged()) return;
    let entries;
    try {
      entries = drafts.entries(project);
    } catch {
      return;
    }
    for (const { kind, index, value } of entries) {
      const layout = kind === 'layout';
      const room = layout ? value.rooms[index] : value;
      const box = el(
        'div',
        'hs-stack hs-recovery',
        heading(layout ? t('Unsaved device layout') : t('Unsaved room')),
        note(room.name || t('New room')),
        el(
          'div',
          'hs-row',
          action(
            t('Resume'),
            () =>
              layout
                ? devices(index, undefined, false, value)
                : edit(index, null, value.areaId, value),
            'play',
            'hs-primary hs-compact'
          ),
          action(
            t('Discard'),
            () => {
              discard(kind, index);
              box.remove();
            },
            '',
            'hs-compact'
          )
        )
      );
      body.prepend(box);
    }
  }
  function home(index = selected) {
    selected = Math.max(
      0,
      Math.min(Number.isInteger(index) ? index : selected, project.rooms.length - 1)
    );
    if (!project.rooms.length) {
      capture();
      recover();
      return;
    }
    screen((props) =>
      dashboard({
        ...props,
        initial: selected,
        preferences,
        simulate: options.simulate,
        actions: {
          edit,
          ambient(index, source) {
            const room = { ...project.rooms[index] };
            if (source)
              room.ambient = {
                id: source.id,
                name: source.name,
                ...(source.registryId && { registryId: source.registryId }),
              };
            else delete room.ambient;
            if (write(replaceRoom(project, index, room))) home(index);
          },
          devices,
          manage,
          checklist: list,
          capture: (i, id) => {
            selected = i;
            capture(id);
          },
        },
      })
    );
    recover();
  }
  function manage(index = selected) {
    selected = index;
    screen((props) =>
      manageHome({
        ...props,
        store,
        manage: () => manage(index),
        home,
        clear: () => {
          try {
            if (roomKey(state.CONFIG) !== key) throw new Error('changed');
            store.clear();
            resetLocal();
            project = store.load();
            home(0);
          } catch {
            showToast(t('Could not save this room on this computer.'), 'error');
          }
        },
      })
    );
  }
  function starter(back) {
    screen((props) => starterSetup({ ...props, home, back }));
  }
  function list(index = selected) {
    selected = index;
    screen((props) =>
      checklist({
        ...props,
        home: () => home(index),
        open: home,
        starter: () => starter(() => list(index)),
        capture: (areaId) => {
          if (
            !areaId ||
            write({
              ...project,
              pending: areaId,
              skipped: project.skipped.filter((id) => id !== areaId),
            })
          )
            capture(areaId);
        },
      })
    );
  }
  function edit(index, source = null, areaId = '', resume) {
    if (resume?.review) source = { outline: resume.points, recovered: true, lens: resume.lens };
    if (project.rooms[index]) selected = index;
    screen((props) =>
      editRoom({
        ...props,
        index,
        source,
        areaId,
        resume,
        autosave: (value) => autosave('room', index, value),
        videoSaved: () => videoSaved(source.file),
        back: () =>
          confirmLoss(() => {
            discard('room', index);
            home();
          }),
        rescan: () => capture(project.rooms[index].areaId, index),
        save: (room, floor) => {
          if (write(replaceRoom(project, index, room, floor))) {
            discard('room', index);
            preferences.save({}, room);
            home(index);
          }
        },
        remove: () => {
          if (write({ ...project, rooms: project.rooms.filter((_, i) => i !== index) })) {
            discard('room', index);
            home(index);
          }
        },
      })
    );
    warnVideo = transient(source?.file);
  }
  function devices(index, initial, startPicker = false, resume) {
    selected = index;
    screen((props) =>
      placeDevices({
        ...props,
        index,
        initial,
        startPicker,
        resume,
        autosave: (value) => autosave('layout', index, value),
        back: () => {
          discard('layout', index);
          home(index);
        },
        save: (next) => {
          if (write(next)) {
            discard('layout', index);
            home(index);
          }
        },
      })
    );
  }
  function capture(areaId, index = project.rooms.length) {
    const existing = project.rooms[index];
    const back = () => (existing ? edit(index) : home());
    function scan(id, address, temporary) {
      screen(
        (props) =>
          void pairPhone({
            ...props,
            address,
            temporary,
            open: (file, marks, lens) => processVideo(index, id, file, marks, lens),
            restart: (...args) => scan(id, ...args),
            back: () => capture(id, index),
          })
      );
    }
    screen((props) =>
      captureSetup({
        ...props,
        areaId,
        existing,
        home: back,
        example: sampleHome(),
        actions: {
          scan,
          outline: (id, { marks, lens }) => processVideo(index, id, null, marks, lens),
          video: (id, file) => processVideo(index, id, file, []),
          draw: (id) => edit(index, null, id),
          manage: () => manage(),
          checklist: () => list(),
          starter: () => starter(() => capture(areaId, index)),
          engine: props.engine,
          remember: (id) => {
            if (!existing && id !== project.pending) write({ ...project, pending: id });
          },
        },
      })
    );
  }
  function processVideo(index, areaId, file, marks, lens = 1.5, returnToMarks) {
    const back = returnToMarks || (() => confirmLoss(() => capture(areaId, index)));
    const corners = fromCorners(marks, lens);
    if (corners) {
      // Phone angles determine the outline even when a device records
      // a codec the desktop does not support, or the walls are blank.
      edit(
        index,
        {
          outline: corners,
          marked: true,
          marks,
          file,
          lens,
          rebuild:
            file &&
            (() =>
              processVideo(index, areaId, file, [], lens, () =>
                processVideo(index, areaId, file, marks, lens)
              )),
        },
        areaId
      );
      return;
    }
    if (!file && marks.length) return back();
    screen(({ signal, engine }) => {
      const video = el('video', 'hs-video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      const bar = el('progress', 'hs-progress');
      bar.max = 100;
      const status = note(t('Reading video...'));
      status.setAttribute('role', 'status');
      const failure = el('p', 'hs-warning');
      warnVideo = transient(file);
      const manual = action(
        t('Draw room'),
        () => confirmLoss(() => edit(index, null, areaId)),
        'pencil'
      );
      manual.hidden = true;
      body.append(
        heading(t('Build room')),
        video,
        bar,
        status,
        failure,
        videoCopy(file, () => videoSaved(file))
      );
      footer.append(action(t('Cancel'), back), manual);
      let url,
        matching = false;
      signal.addEventListener(
        'abort',
        () => {
          if (matching) api.cancelRoomReconstruction().catch(() => {});
          video.pause();
          video.removeAttribute('src');
          video.load();
          if (url) URL.revokeObjectURL(url);
        },
        { once: true }
      );
      async function run() {
        if (file?.size > MAX_FILE_SIZE) throw new Error('size');
        // The disconnected demo can use a fixed local fixture. Run it through
        // the exact same decoder and matching pipeline as a user's own file.
        if (file) url = URL.createObjectURL(file);
        await openVideo(video, url || './out/home-scan/test-room.mp4', signal);
        // Check the clip before offering a download. Keep the bounded sample
        // in this screen so the user only has to decode the video once.
        status.textContent = t('Sampling clear views...');
        const sample = await extractFrames(video, signal, (fraction) => {
          bar.value = fraction * 100;
          status.textContent =
            t('Sampling clear views...') + ' ' + formatPercent(Math.round(bar.value));
        });
        if (signal.aborted) return;
        const ready = await api.roomEngineReady();
        if (signal.aborted) return;
        if (ready === true) return match(sample);
        fail(new Error('unavailable'));
        if (!api.roomEngineStatus) return;
        const install = el('div', 'hs-stack hs-engine');
        body.append(install);
        engine(install, true, () => {
          if (signal.aborted) return;
          install.remove();
          video.pause();
          video.controls = false;
          manual.hidden = true;
          failure.textContent = '';
          bar.hidden = status.hidden = false;
          match(sample).catch(fail);
        });
      }
      async function match({ frames, issue }) {
        bar.removeAttribute('value');
        status.textContent = t(
          'Matching camera positions and finding walls. This can take a few minutes.'
        );
        matching = true;
        const result = await api.reconstructRoom(frames).catch(() => ({ error: 'engine' }));
        matching = false;
        if (signal.aborted) return;
        if (result?.error)
          throw new Error(result.error === 'coverage' && issue ? issue : result.error);
        if (!result?.cloud?.length) throw new Error('coverage');
        if (!validOutline(result.outline)) result.outline = [];
        edit(index, { ...result, file, lens }, areaId);
      }
      function fail(error) {
        if (signal.aborted) return;
        bar.hidden = status.hidden = true;
        failure.textContent = message(error.message);
        manual.hidden = false;
        video.hidden = !video.videoWidth;
        if (!video.hidden) {
          video.controls = true;
          video.currentTime = 0;
        }
      }
      run().catch(fail);
    });
  }
  home();
  openDialog(modal, {
    dismiss,
    dismissOnBackdrop: false,
    focusFallback: '#home-scan-btn',
    labelledBy: title,
    initialFocus: () =>
      body.querySelector('#hs-start') || body.querySelector('button:not([hidden])'),
  });
}
