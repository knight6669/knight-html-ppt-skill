/* knight-html-ppt-skill :: editor.js */
(function () {
  'use strict';

  if (window.KnightDeckEditor) return;
  if (/[?&](preview|presenter)=/.test(location.search || '')) return;

  const deck = document.querySelector('.deck');
  if (!deck) return;

  const state = {
    active: false,
    dirty: false,
    selected: null,
    editingText: null,
    history: [],
    historyIndex: -1,
    idSeq: 1,
    drag: null,
    saving: false,
    editRevision: 0,
    savedTextRange: null,
    toastTimer: 0
  };

  const EXCLUDED_SELECTOR = [
    '.knight-editor-ui',
    '.deck-footer',
    '.slide-number',
    '.notes',
    'aside.notes',
    '.speaker-notes',
    '.progress-bar',
    '.notes-overlay',
    '.overview',
    '.page-navigator',
    '.page-nav-hotspot',
    '.slide-fx',
    'script',
    'style',
    'link',
    '[data-knight-flow-placeholder-for]',
    '[data-edit-lock="true"]'
  ].join(',');

  const TEXT_SELECTOR = [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'li',
    'span',
    'b',
    'strong',
    'em',
    'small',
    'th',
    'td',
    '[data-edit-text]:not([data-edit-text="false"])',
    '.h1',
    '.h2',
    '.h3',
    '.h4',
    '.lede',
    '.kicker',
    '.eyebrow',
    '.small-label',
    '.label',
    '.value',
    '.unit'
  ].join(',');

  const BLOCK_SELECTOR = [
    TEXT_SELECTOR,
    'img',
    'svg',
    '.card',
    '.card-soft',
    '.metric-card',
    '.mini-kpi',
    '.scan-card',
    '.state-card',
    '.comparison-panel',
    '.scan-board',
    '.kpi-wall',
    '.cover-layout',
    '.section-title',
    '.image-layer',
    '.image-vignette',
    '.two-pane',
    '.grid',
    '.row',
    '[data-edit-group="true"]'
  ].join(',');

  const COLOR_SWATCHES = [
    ['墨黑', '#111827'],
    ['深灰', '#374151'],
    ['纯白', '#ffffff'],
    ['品牌蓝', '#2563eb'],
    ['湖蓝', '#0ea5e9'],
    ['青绿', '#14b8a6'],
    ['绿色', '#10b981'],
    ['琥珀', '#f59e0b'],
    ['橙色', '#f97316'],
    ['红色', '#ef4444'],
    ['玫红', '#ec4899'],
    ['紫色', '#8b5cf6']
  ];

  const draftKey = 'knight-html-ppt-editor-draft:v1:' + location.pathname;
  const sourceName = decodeURIComponent(location.pathname.split('/').pop() || '');
  const canWriteSource = location.protocol === 'file:' &&
    !document.documentElement.hasAttribute('data-knight-standalone') &&
    /\.html?$/i.test(sourceName) && typeof window.showOpenFilePicker === 'function';
  let sourceHandle;
  let sourcePickerLocation;
  const sourceHandleReady = canWriteSource ? accessSourceHandle().then(handle => {
    if (handle?.name === sourceName) {
      sourceHandle = handle;
      sourcePickerLocation = handle;
    }
  }) : Promise.resolve();

  const ui = buildUI();
  document.body.append(ui.toolbar, ui.selection, ui.actions, ui.inspector, ui.hover, ui.svgInput, ui.toast, ui.modalBackdrop);

  state.history = [captureSlides()];
  state.historyIndex = 0;
  updateToolbarState();
  maybeOfferDraftRestore();

  window.KnightDeckEditor = {
    enter,
    exit,
    save,
    serialize: serializeDocument,
    undo,
    redo,
    isActive: () => state.active
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('dblclick', onDoubleClick, true);
  document.addEventListener('knight-slide-change', clearSelection);
  deck.addEventListener('pointermove', updateHoverHint);
  deck.addEventListener('pointerleave', hideHoverHint);
  window.addEventListener('resize', syncSelectionBox);
  window.addEventListener('resize', positionColorMenu);
  window.addEventListener('scroll', syncSelectionBox, true);

  function buildUI() {
    const toolbar = document.createElement('div');
    toolbar.className = 'knight-editor-toolbar knight-editor-ui';
    toolbar.setAttribute('data-wheel-ignore', 'true');
    const colorSwatches = COLOR_SWATCHES.map(([name, value]) => [
      '<button class="knight-editor-color-swatch" data-editor-color="', value,
      '" type="button" title="', name,
      '" style="--swatch:', value, '"><span>', name, '</span></button>'
    ].join('')).join('');
    toolbar.innerHTML = [
      '<button class="knight-editor-button knight-editor-primary" data-editor-action="save" type="button" title="保存 Ctrl+S">保存</button>',
      '<button class="knight-editor-button" data-editor-action="undo" type="button" title="撤销 Ctrl+Z">↶</button>',
      '<button class="knight-editor-button" data-editor-action="redo" type="button" title="重做 Ctrl+Y">↷</button>',
      '<span class="knight-editor-separator" aria-hidden="true"></span>',
      '<button class="knight-editor-button" data-editor-command="bold" type="button" title="加粗">B</button>',
      '<label class="knight-editor-field">字号 <input class="knight-editor-font-size" type="number" min="10" max="180" step="1" value="32"></label>',
      '<label class="knight-editor-field">行距 <select class="knight-editor-line-height" title="行距">',
      '<option value="">自动</option><option value="1">1.0</option><option value="1.2">1.2</option>',
      '<option value="1.4">1.4</option><option value="1.5">1.5</option><option value="1.6">1.6</option>',
      '<option value="1.8">1.8</option><option value="2">2.0</option></select></label>',
      '<div class="knight-editor-color-group">',
      '<button class="knight-editor-color-button" data-editor-action="color-menu" type="button" title="文字颜色" aria-expanded="false" aria-controls="knight-editor-color-panel">',
      '<span>颜色</span><i class="knight-editor-current-color" aria-hidden="true"></i>',
      '</button>',
      '<div class="knight-editor-color-menu" id="knight-editor-color-panel" role="group" aria-label="文字颜色" hidden>',
      '<div class="knight-editor-color-field" tabindex="0" role="group" aria-label="饱和度和明度，使用方向键微调"><i aria-hidden="true"></i></div>',
      '<input class="knight-editor-color-hue" type="range" min="0" max="359" value="0" aria-label="色相">',
      '<div class="knight-editor-color-entry"><label class="knight-editor-color-hex">',
      '<i class="knight-editor-color-preview" aria-hidden="true"></i><span>HEX</span>',
      '<input class="knight-editor-color" type="text" maxlength="7" spellcheck="false" autocomplete="off" value="#111216" aria-label="HEX 色值"></label>',
      '<button class="knight-editor-color-apply" data-editor-action="apply-color" type="button">应用</button></div>',
      '<div class="knight-editor-color-title">常用颜色</div>',
      '<div class="knight-editor-color-grid">', colorSwatches, '</div>',
      '</div>',
      '</div>',
      '<span class="knight-editor-separator" aria-hidden="true"></span>',
      '<button class="knight-editor-button" data-editor-align="left" type="button" title="左对齐">左</button>',
      '<button class="knight-editor-button" data-editor-align="center" type="button" title="居中">中</button>',
      '<button class="knight-editor-button" data-editor-align="right" type="button" title="右对齐">右</button>',
      '<span class="knight-editor-separator" aria-hidden="true"></span>',
      '<span class="knight-editor-status">按 V 进入编辑，Esc 退出</span>'
    ].join('');

    const selection = document.createElement('div');
    selection.className = 'knight-editor-selection knight-editor-ui';
    selection.setAttribute('data-wheel-ignore', 'true');
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach(handle => {
      const node = document.createElement('span');
      node.className = 'knight-editor-handle';
      node.setAttribute('data-handle', handle);
      selection.appendChild(node);
    });

    const actions = document.createElement('div');
    actions.className = 'knight-editor-object-actions knight-editor-ui';
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', '所选对象操作');
    actions.setAttribute('data-wheel-ignore', 'true');
    actions.hidden = true;
    actions.innerHTML = [
      '<button type="button" data-object-action="clone" aria-label="克隆文字" title="克隆文字（Ctrl+C）">',
      '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.5" height="9.5" rx="1.7"/><path d="M12.5 4.5v-.3a1.7 1.7 0 0 0-1.7-1.7H4.2a1.7 1.7 0 0 0-1.7 1.7v6.6a1.7 1.7 0 0 0 1.7 1.7h.3"/></svg></button>',
      '<button type="button" data-object-action="delete" class="is-danger" aria-label="删除对象" title="删除对象（Delete）">',
      '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 5h13M8 5V3h4v2M5.5 5l.7 11.2a1 1 0 0 0 1 .8h5.6a1 1 0 0 0 1-.8L14.5 5M8.5 8.5v5m3-5v5"/></svg></button>'
    ].join('');
    actions.addEventListener('pointerdown', stopUIEvent);
    actions.addEventListener('mousedown', stopUIEvent);
    actions.addEventListener('click', event => {
      const action = event.target.closest('button')?.dataset.objectAction;
      if (action === 'clone') cloneText();
      if (action === 'delete') deleteSelectedObject();
      event.stopPropagation();
    });

    const toast = document.createElement('div');
    toast.className = 'knight-editor-toast knight-editor-ui';

    const inspector = document.createElement('aside');
    inspector.className = 'knight-editor-inspector knight-editor-ui';
    inspector.hidden = true;
    inspector.setAttribute('data-wheel-ignore', 'true');
    inspector.setAttribute('aria-label', '对象属性');
    inspector.innerHTML = '<b>对象属性</b><small>位置与尺寸 · px</small><div>' +
      [['X','left'],['Y','top'],['宽','width'],['高','height']].map(([label, prop]) =>
        '<label>' + label + '<input type="number" step="1" data-box="' + prop + '"></label>'
      ).join('') + '</div>';
    inspector.addEventListener('change', changeBox);

    const hover = document.createElement('div');
    hover.className = 'knight-editor-hover knight-editor-ui';
    hover.hidden = true;
    hover.setAttribute('aria-hidden', 'true');

    const svgInput = document.createElement('input');
    svgInput.className = 'knight-editor-svg-input knight-editor-ui';
    svgInput.hidden = true;
    svgInput.setAttribute('aria-label', '编辑 SVG 文字');
    svgInput.setAttribute('data-wheel-ignore', 'true');
    svgInput.addEventListener('blur', () => finishTextEdit());

    const modalBackdrop = document.createElement('div');
    modalBackdrop.className = 'knight-editor-modal-backdrop knight-editor-ui';
    modalBackdrop.setAttribute('data-wheel-ignore', 'true');
    modalBackdrop.innerHTML = [
      '<div class="knight-editor-modal" role="dialog" aria-modal="true" aria-labelledby="knight-editor-exit-title">',
      '<h2 id="knight-editor-exit-title">保存本次编辑？</h2>',
      '<p>当前页面有未保存修改。保存将保留演示的原有文件格式。</p>',
      '<div class="knight-editor-modal-actions">',
      '<button class="knight-editor-button" data-modal-action="discard" type="button">不保存</button>',
      '<button class="knight-editor-button" data-modal-action="cancel" type="button">继续编辑</button>',
      '<button class="knight-editor-button knight-editor-primary" data-modal-action="save" type="button">保存并退出</button>',
      '</div>',
      '</div>'
    ].join('');

    toolbar.addEventListener('pointerdown', stopUIEvent);
    toolbar.addEventListener('mousedown', stopUIEvent);
    toolbar.addEventListener('click', onToolbarClick);
    toolbar.querySelector('.knight-editor-font-size').addEventListener('change', onFontSizeChange);
    toolbar.querySelector('.knight-editor-line-height').addEventListener('change', onLineHeightChange);
    toolbar.querySelector('.knight-editor-font-size').addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        onFontSizeChange();
      }
    });
    const colorField = toolbar.querySelector('.knight-editor-color-field');
    colorField.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      colorField.focus({ preventScroll: true });
      colorField.setPointerCapture(event.pointerId);
      updateColorPoint(event);
    });
    colorField.addEventListener('pointermove', event => {
      if (colorField.hasPointerCapture(event.pointerId)) updateColorPoint(event);
    });
    toolbar.querySelector('.knight-editor-color-hue').addEventListener('input', onHueInput);
    toolbar.querySelector('.knight-editor-color').addEventListener('input', onHexInput);
    modalBackdrop.addEventListener('pointerdown', stopUIEvent);
    modalBackdrop.addEventListener('click', onModalClick);

    return {
      toolbar,
      selection,
      actions,
      inspector,
      hover,
      svgInput,
      cloneButton: actions.querySelector('[data-object-action="clone"]'),
      deleteButton: actions.querySelector('[data-object-action="delete"]'),
      toast,
      modalBackdrop,
      status: toolbar.querySelector('.knight-editor-status'),
      sizeInput: toolbar.querySelector('.knight-editor-font-size'),
      lineHeightSelect: toolbar.querySelector('.knight-editor-line-height'),
      colorInput: toolbar.querySelector('.knight-editor-color'),
      colorField,
      colorHue: toolbar.querySelector('.knight-editor-color-hue'),
      colorApply: toolbar.querySelector('.knight-editor-color-apply'),
      colorButton: toolbar.querySelector('.knight-editor-color-button'),
      colorMenu: toolbar.querySelector('.knight-editor-color-menu'),
      undoButton: toolbar.querySelector('[data-editor-action="undo"]'),
      redoButton: toolbar.querySelector('[data-editor-action="redo"]')
    };
  }

  function stopUIEvent(event) {
    if (event.type === 'pointerdown' && event.target.closest && event.target.closest('button')) {
      saveCurrentTextRange();
      event.preventDefault();
    }
    if (event.type === 'mousedown' && event.target.closest && event.target.closest('button')) {
      saveCurrentTextRange();
      event.preventDefault();
    }
    event.stopPropagation();
  }

  function onKeyDown(event) {
    if (event.target.closest?.('.knight-export')) return;
    const typingTarget = isTypingTarget(event.target);
    const key = String(event.key || '');
    const mod = event.ctrlKey || event.metaKey;

    if (!state.active && !typingTarget && !mod && !event.altKey && key.toLowerCase() === 'v') {
      enter();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (!state.active) return;

    if (event.isComposing || event.keyCode === 229) return;
    if (!typingTarget && !mod && !event.altKey && key.toLowerCase() === 'v') {
      exit();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.target === ui.svgInput && (key === 'Enter' || key === 'Escape')) {
      finishTextEdit(key === 'Escape');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (key === 'Escape' && isColorMenuOpen()) {
      closeColorMenu(true);
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (ui.colorMenu.contains(event.target)) {
      if (event.target === ui.colorInput && key === 'Enter' && !mod) {
        applyDraftColor();
        event.preventDefault();
      } else if (event.target === ui.colorField && !mod && moveColorPoint(key, event.shiftKey)) {
        event.preventDefault();
      }
      event.stopPropagation();
      return;
    }

    if (mod && key.toLowerCase() === 's') {
      save();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (mod && key.toLowerCase() === 'b' && (!typingTarget || event.target.closest('[contenteditable="true"]'))) {
      toggleBold();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (mod && key.toLowerCase() === 'z') {
      if (event.shiftKey) redo();
      else undo();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (mod && key.toLowerCase() === 'y') {
      redo();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (key === 'Escape') {
      if (state.editingText) finishTextEdit();
      else exit();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (state.editingText && key === 'Enter' && !mod && !event.altKey &&
        nodeIsInside(state.editingText, event.target)) {
      event.preventDefault();
      event.stopPropagation();
      insertEditableLineBreak();
      return;
    }

    if (typingTarget) {
      if (key === 'Enter' && event.target.matches('.knight-editor-font-size, [data-box]')) {
        event.target.blur();
        event.preventDefault();
      }
      event.stopPropagation();
      return;
    }

    if (!state.editingText && !event.altKey && !ui.modalBackdrop.classList.contains('is-open')) {
      const clone = mod && !event.shiftKey && key.toLowerCase() === 'c' && canCloneText(state.selected);
      const remove = !mod && !event.shiftKey && key === 'Delete' && canDeleteObject(state.selected);
      if (clone || remove) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (clone) cloneText();
        else deleteSelectedObject();
        return;
      }
    }

    if (!mod && !event.altKey && key === 'Enter' &&
        !event.target.closest('.knight-editor-ui') && isTextEditable(state.selected)) {
      startTextEdit(state.selected);
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (isDeckNavigationKey(key)) {
      return;
    }
    event.stopPropagation();
  }

  function isTypingTarget(target) {
    return !!(target && target.closest &&
      target.closest('input, textarea, select, [contenteditable="true"]'));
  }

  function isDeckNavigationKey(key) {
    return [
      'ArrowRight',
      'ArrowLeft',
      'ArrowUp',
      'ArrowDown',
      ' ',
      'PageDown',
      'PageUp',
      'Home',
      'End',
      'Enter',
      'Backspace'
    ].includes(key);
  }

  function enter() {
    if (state.active) return;
    state.active = true;
    document.body.classList.add('knight-editor-active');
    setStatus('点击选择 · 拖动移动 · 双击改字');
    showToast('已进入编辑模式。按 Esc 退出，Ctrl+Z 撤销。');
    syncSelectionBox();
  }

  async function exit(options) {
    const opts = options || {};
    if (!state.active) return true;
    if (state.dirty && !opts.force) {
      return showExitPrompt();
    }
    finishTextEdit();
    clearSelection();
    state.active = false;
    document.body.classList.remove('knight-editor-active');
    setStatus(state.dirty ? '有未保存修改' : '已退出编辑模式', state.dirty ? 'dirty' : '');
    return true;
  }

  async function showExitPrompt() {
    closeColorMenu();
    ui.modalBackdrop.classList.add('is-open');
    return new Promise(resolve => {
      ui.modalResolve = resolve;
    });
  }

  async function onModalClick(event) {
    const button = event.target.closest('[data-modal-action]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const action = button.getAttribute('data-modal-action');
    if (action === 'cancel') {
      closeModal(false);
      return;
    }
    if (action === 'discard') {
      closeModal(true);
      await exit({ force: true });
      return;
    }
    if (action === 'save') {
      const result = await save();
      if (result.pending) return;
      if (!result.method || state.dirty) {
        closeModal(false);
        return;
      }
      closeModal(true);
      await exit({ force: true });
    }
  }

  function closeModal(result) {
    ui.modalBackdrop.classList.remove('is-open');
    if (ui.modalResolve) {
      ui.modalResolve(result);
      ui.modalResolve = null;
    }
  }

  function onPointerDown(event) {
    if (!state.active) return;
    if (isColorMenuOpen() && event.target.closest && !event.target.closest('.knight-editor-color-group')) {
      closeColorMenu();
    }
    const handle = event.target.closest && event.target.closest('.knight-editor-handle');
    if (handle && state.selected) {
      startResize(event, handle.getAttribute('data-handle'));
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (event.target.closest && event.target.closest('.knight-editor-ui')) return;

    if (state.editingText && event.target.closest('[contenteditable="true"]')) {
      event.stopPropagation();
      return;
    }

    const editable = findEditableElement(event.target);
    if (!editable) {
      clearSelection();
      event.stopPropagation();
      return;
    }

    selectElement(editable);
    hideHoverHint();
    if (event.button === 0) {
      document.activeElement?.blur();
    }
    if (event.button === 0 && !isTableCell(editable)) {
      startDrag(event, editable);
      event.preventDefault();
    }
    event.stopPropagation();
  }

  function onDoubleClick(event) {
    if (!state.active) return;
    if (event.target.closest && event.target.closest('.knight-editor-ui')) return;
    const editable = findEditableElement(event.target);
    if (!editable || !isTextEditable(editable)) return;
    selectElement(editable);
    startTextEdit(editable);
    event.preventDefault();
    event.stopPropagation();
  }

  function findEditableElement(target) {
    let node = target && target.nodeType === 1 ? target : target && target.parentElement;
    if (!node || !node.closest) return null;
    if (node.closest('.knight-editor-ui')) return null;
    const slide = node.closest('.slide');
    if (!slide || !slide.classList.contains('is-active')) return null;

    for (let el = node; el && el !== slide && el !== deck; el = el.parentElement) {
      if (isExcluded(el)) return null;
      if (el.matches && el.matches(BLOCK_SELECTOR)) return el;
    }
    return null;
  }

  function isExcluded(el) {
    return !!(el && el.closest && el.closest(EXCLUDED_SELECTOR));
  }

  function isTextEditable(el) {
    return !!el && el.matches(TEXT_SELECTOR) &&
      (el.namespaceURI !== 'http://www.w3.org/2000/svg' || isSvgText(el)) &&
      (el.hasAttribute('data-edit-text') || isTableCell(el) || !!el.textContent.trim());
  }

  function isSvgText(el) {
    return el.namespaceURI === 'http://www.w3.org/2000/svg' && el.localName === 'text';
  }

  function canCloneText(el) {
    return isTextEditable(el) && !!el.textContent.trim();
  }

  function isTableCell(el) {
    return el.matches('th, td');
  }

  function updateHoverHint(event) {
    if (!state.active || state.editingText || state.drag || event.pointerType === 'touch' ||
        event.target.closest('.knight-editor-ui')) return hideHoverHint();
    const el = findEditableElement(event.target);
    if (!el && !isExcluded(event.target)) return hideHoverHint();
    const locked = !el;
    ui.hover.textContent = locked ? '已锁定' : isTextEditable(el) ? '可编辑 · 双击或 Enter' : '可选中 · 拖动调整';
    ui.hover.classList.toggle('is-locked', locked);
    ui.hover.hidden = false;
    ui.hover.style.left = Math.max(4, Math.min(event.clientX + 14, innerWidth - ui.hover.offsetWidth - 8)) + 'px';
    ui.hover.style.top = Math.max(4, Math.min(event.clientY + 18, innerHeight - ui.hover.offsetHeight - 8)) + 'px';
  }

  function hideHoverHint() {
    ui.hover.hidden = true;
  }

  function selectElement(el) {
    if (state.selected === el) {
      syncSelectionBox();
      return;
    }
    finishTextEdit();
    if (state.selected) state.selected.removeAttribute('data-knight-edit-selected');
    state.selected = el;
    ensureEditId(el);
    el.setAttribute('data-knight-edit-selected', 'true');
    document.body.classList.add('knight-editor-has-selection');
    syncToolbarFromSelection();
    syncSelectionBox();
  }

  function clearSelection() {
    finishTextEdit();
    hideHoverHint();
    if (state.selected) state.selected.removeAttribute('data-knight-edit-selected');
    state.selected = null;
    document.body.classList.remove('knight-editor-has-selection');
    ui.selection.classList.remove('is-visible');
    ui.actions.hidden = true;
    ui.inspector.hidden = true;
    syncToolbarFromSelection();
  }

  function ensureEditId(el) {
    if (!el.hasAttribute('data-knight-edit-id')) {
      el.setAttribute('data-knight-edit-id', 'e' + state.idSeq++);
    }
  }

  function syncSelectionBox() {
    const el = state.selected;
    if (!state.active || !el || !document.body.contains(el)) {
      ui.selection.classList.remove('is-visible');
      ui.actions.hidden = true;
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      ui.selection.classList.remove('is-visible');
      ui.actions.hidden = true;
      return;
    }
    ui.selection.style.left = rect.left + 'px';
    ui.selection.style.top = rect.top + 'px';
    ui.selection.style.width = rect.width + 'px';
    ui.selection.style.height = rect.height + 'px';
    ui.selection.classList.add('is-visible');
    ui.selection.classList.toggle('is-cell', isTableCell(el));
    syncObjectActions(el, rect);
    syncInspector(el);
  }

  function syncObjectActions(el, rect) {
    const { actions, cloneButton, deleteButton } = ui;
    cloneButton.hidden = !canCloneText(el);
    deleteButton.hidden = !canDeleteObject(el);
    const cell = isTableCell(el);
    deleteButton.title = cell ? '清空单元格（Delete）' : '删除对象（Delete）';
    deleteButton.setAttribute('aria-label', cell ? '清空单元格' : '删除对象');
    actions.hidden = !!state.editingText || !!state.drag?.moved || (cloneButton.hidden && deleteButton.hidden);
    if (actions.hidden) return;

    const gap = 10;
    const inset = 8;
    const { offsetWidth: width, offsetHeight: height } = actions;
    const fitsBeside = rect.right + gap + width <= innerWidth - inset;
    const left = fitsBeside ? rect.right + gap : rect.right - width;
    let top = rect.bottom - height;
    if (!fitsBeside) {
      const below = rect.bottom + gap;
      top = below + height <= innerHeight - inset ? below : rect.top - height - gap;
    }
    actions.style.left = Math.max(inset, Math.min(left, innerWidth - width - inset)) + 'px';
    actions.style.top = Math.max(inset, Math.min(top, innerHeight - height - inset)) + 'px';
  }

  function syncInspector(el) {
    ui.inspector.hidden = !state.active;
    const box = objectBox(el);
    ui.inspector.querySelectorAll('[data-box]').forEach(input => {
      input.disabled = isTableCell(el) && ['left', 'top'].includes(input.dataset.box);
      if (document.activeElement !== input) input.value = Math.round(box[input.dataset.box]);
    });
  }

  function objectBox(el) {
    if (!isSvgText(el)) return readElementBox(el);
    const rect = el.getBoundingClientRect();
    const slide = el.closest('.slide').getBoundingClientRect();
    return { left: rect.left - slide.left, top: rect.top - slide.top, width: rect.width, height: rect.height };
  }

  function changeBox(event) {
    const el = state.selected;
    const prop = event.target.dataset.box;
    const value = event.target.valueAsNumber;
    if (!el || !prop || !Number.isFinite(value)) return;
    finishTextEdit();
    const box = objectBox(el);
    const next = { ...box, [prop]: ['width', 'height'].includes(prop) ? Math.max(1, value) : value };
    if (isSvgText(el)) {
      setSvgBox(el, box, next);
    } else if (isTableCell(el)) {
      if (prop === 'width' || prop === 'height') el.style[prop] = next[prop] + 'px';
    } else {
      freezeElement(el);
      setElementBox(el, next);
    }
    markDirty();
    recordState();
    syncSelectionBox();
    event.target.value = Math.round(objectBox(el)[prop]);
  }

  function setSvgBox(el, previous, next) {
    const ctm = el.parentElement.getScreenCTM();
    if (!ctm || !previous.width || !previous.height) return;
    const parentMatrix = new DOMMatrix([ctm.a, ctm.b, ctm.c, ctm.d, ctm.e, ctm.f]);
    const rect = el.getBoundingClientRect();
    const transform = new DOMMatrix()
      .translate(rect.left + next.left - previous.left, rect.top + next.top - previous.top)
      .scale(next.width / previous.width, next.height / previous.height)
      .translate(-rect.left, -rect.top);
    const relative = parentMatrix.inverse().multiply(transform).multiply(parentMatrix);
    const existing = el.transform.baseVal.consolidate()?.matrix;
    const matrix = existing ? relative.multiply(new DOMMatrix([
      existing.a, existing.b, existing.c, existing.d, existing.e, existing.f
    ])) : relative;
    el.setAttribute('transform', 'matrix(' + [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join(' ') + ')');
  }

  function startDrag(event, el) {
    state.drag = {
      type: 'drag',
      pointerId: event.pointerId,
      el,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      box: null
    };
    try { el.setPointerCapture && el.setPointerCapture(event.pointerId); } catch (err) {}
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
  }

  function startResize(event, handle) {
    const el = state.selected;
    if (isTableCell(el)) return;
    const box = isSvgText(el) ? objectBox(el) : freezeElement(el);
    state.drag = {
      type: 'resize',
      pointerId: event.pointerId,
      el,
      handle,
      startX: event.clientX,
      startY: event.clientY,
      moved: true,
      box
    };
    try { ui.selection.setPointerCapture && ui.selection.setPointerCapture(event.pointerId); } catch (err) {}
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerUp, true);
  }

  function onPointerMove(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;

    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    if (!drag.moved) {
      drag.box = isSvgText(drag.el) ? objectBox(drag.el) : freezeElement(drag.el);
      drag.moved = true;
    }

    const next = drag.type === 'drag' ? {
        left: drag.box.left + dx,
        top: drag.box.top + dy,
        width: drag.box.width,
        height: drag.box.height
    } : nextResizeBox(drag.box, drag.handle, dx, dy);
    if (isSvgText(drag.el)) {
      setSvgBox(drag.el, objectBox(drag.el), next);
    } else {
      setElementBox(drag.el, next);
    }
    syncSelectionBox();
    markDirty();
    event.preventDefault();
    event.stopPropagation();
  }

  function onPointerUp(event) {
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    document.removeEventListener('pointermove', onPointerMove, true);
    document.removeEventListener('pointerup', onPointerUp, true);
    if (drag.moved) recordState();
    state.drag = null;
    syncSelectionBox();
    event.preventDefault();
    event.stopPropagation();
  }

  function freezeElement(el) {
    const box = readElementBox(el);
    const computed = getComputedStyle(el);
    if (computed.position !== 'absolute') {
      ensureFlowPlaceholder(el, box, computed);
      el.style.position = 'absolute';
      el.style.left = box.left + 'px';
      el.style.top = box.top + 'px';
      el.style.width = box.width + 'px';
      el.style.height = box.height + 'px';
      el.style.margin = '0';
      if (!el.style.zIndex) el.style.zIndex = '20';
    }
    return readElementBox(el);
  }

  function ensureFlowPlaceholder(el, box, computed) {
    if (!el.parentElement || computed.position === 'fixed') return;
    if (findFlowPlaceholder(el)) return;

    const placeholder = createFlowPlaceholderElement(el);
    placeholder.className = 'knight-editor-flow-placeholder';
    placeholder.setAttribute('data-knight-flow-placeholder-for', ensureFlowId(el));
    placeholder.setAttribute('data-edit-lock', 'true');
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.setAttribute('role', 'presentation');
    applyFlowPlaceholderStyle(placeholder, box, computed);
    el.parentElement.insertBefore(placeholder, el);
  }

  function ensureFlowId(el) {
    let id = el.getAttribute('data-knight-flow-id');
    if (!id) {
      id = 'f' + Date.now().toString(36) + '-' + state.idSeq++;
      el.setAttribute('data-knight-flow-id', id);
    }
    return id;
  }

  function findFlowPlaceholder(el) {
    const id = el.getAttribute('data-knight-flow-id');
    if (!id || !el.parentElement) return null;
    return Array.from(el.parentElement.children)
      .find(child => child.getAttribute('data-knight-flow-placeholder-for') === id) || null;
  }

  function createFlowPlaceholderElement(el) {
    if (el.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      return document.createElement(el.tagName.toLowerCase());
    }
    return document.createElement('div');
  }

  function applyFlowPlaceholderStyle(placeholder, box, computed) {
    const display = computed.display === 'inline' ? 'inline-block' : (computed.display === 'contents' ? 'block' : computed.display);
    placeholder.style.setProperty('display', display || 'block');
    placeholder.style.setProperty('box-sizing', 'border-box');
    placeholder.style.setProperty('width', Math.max(1, box.width) + 'px');
    placeholder.style.setProperty('height', Math.max(1, box.height) + 'px');
    placeholder.style.setProperty('min-width', '0');
    placeholder.style.setProperty('min-height', '0');
    placeholder.style.setProperty('margin-top', computed.marginTop);
    placeholder.style.setProperty('margin-right', computed.marginRight);
    placeholder.style.setProperty('margin-bottom', computed.marginBottom);
    placeholder.style.setProperty('margin-left', computed.marginLeft);
    placeholder.style.setProperty('padding', '0');
    placeholder.style.setProperty('border', '0');
    placeholder.style.setProperty('overflow', 'hidden');
    placeholder.style.setProperty('visibility', 'hidden', 'important');
    placeholder.style.setProperty('opacity', '0', 'important');
    placeholder.style.setProperty('pointer-events', 'none', 'important');
    placeholder.style.setProperty('user-select', 'none', 'important');
    placeholder.style.setProperty('flex-grow', computed.flexGrow);
    placeholder.style.setProperty('flex-shrink', computed.flexShrink);
    placeholder.style.setProperty('flex-basis', computed.flexBasis);
    placeholder.style.setProperty('align-self', computed.alignSelf);
    placeholder.style.setProperty('justify-self', computed.justifySelf);
    placeholder.style.setProperty('order', computed.order);
    placeholder.style.setProperty('grid-column-start', computed.gridColumnStart);
    placeholder.style.setProperty('grid-column-end', computed.gridColumnEnd);
    placeholder.style.setProperty('grid-row-start', computed.gridRowStart);
    placeholder.style.setProperty('grid-row-end', computed.gridRowEnd);
    placeholder.style.setProperty('vertical-align', computed.verticalAlign);
  }

  function readElementBox(el) {
    const context = getPositionContext(el);
    const contextRect = context && context.getBoundingClientRect
      ? context.getBoundingClientRect()
      : { left: 0, top: 0 };
    const rect = el.getBoundingClientRect();
    return {
      left: rect.left - contextRect.left,
      top: rect.top - contextRect.top,
      width: rect.width,
      height: rect.height
    };
  }

  function getPositionContext(el) {
    if (getComputedStyle(el).position === 'fixed') return document.documentElement;
    const offsetParent = el.offsetParent;
    if (offsetParent && offsetParent.nodeType === 1) return offsetParent;

    for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.position !== 'static' || createsContainingBlock(style)) return node;
    }
    return document.documentElement;
  }

  function createsContainingBlock(style) {
    return style.transform !== 'none' ||
      style.perspective !== 'none' ||
      style.filter !== 'none' ||
      style.backdropFilter !== 'none' ||
      style.contain.indexOf('layout') !== -1 ||
      style.contain.indexOf('paint') !== -1;
  }

  function setElementBox(el, box) {
    el.style.left = Math.round(box.left) + 'px';
    el.style.top = Math.round(box.top) + 'px';
    el.style.width = Math.max(24, Math.round(box.width)) + 'px';
    el.style.height = Math.max(18, Math.round(box.height)) + 'px';
  }

  function nextResizeBox(box, handle, dx, dy) {
    const next = {
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height
    };
    if (handle.includes('e')) next.width = box.width + dx;
    if (handle.includes('s')) next.height = box.height + dy;
    if (handle.includes('w')) {
      next.left = box.left + dx;
      next.width = box.width - dx;
    }
    if (handle.includes('n')) {
      next.top = box.top + dy;
      next.height = box.height - dy;
    }
    if (next.width < 24) {
      if (handle.includes('w')) next.left -= 24 - next.width;
      next.width = 24;
    }
    if (next.height < 18) {
      if (handle.includes('n')) next.top -= 18 - next.height;
      next.height = 18;
    }
    return next;
  }

  function startTextEdit(el) {
    finishTextEdit();
    hideHoverHint();
    state.editingText = el;
    ui.actions.hidden = true;
    if (isSvgText(el)) {
      const rect = el.getBoundingClientRect();
      ui.svgInput.value = el.textContent;
      ui.svgInput.style.left = Math.max(8, Math.min(rect.left, innerWidth - 220)) + 'px';
      ui.svgInput.style.top = Math.max(8, Math.min(rect.top, innerHeight - 45)) + 'px';
      ui.svgInput.hidden = false;
      ui.svgInput.focus();
      ui.svgInput.select();
      setStatus('Enter 确认 · Esc 取消');
      return;
    }
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('data-knight-editing-text', 'true');
    state.savedTextRange = null;
    el.addEventListener('paste', onPlainTextPaste);
    el.addEventListener('input', onTextInput);
    el.addEventListener('blur', finishTextEdit, { once: true });
    placeCaretAtEnd(el);
    setStatus('正在编辑文字，Esc 完成');
  }

  function finishTextEdit(cancel = false) {
    const el = state.editingText;
    if (!el) return;
    state.editingText = null;
    if (isSvgText(el)) {
      const value = ui.svgInput.value;
      ui.svgInput.hidden = true;
      if (cancel !== true && value !== el.textContent) {
        el.textContent = value;
        markDirty();
      }
    }
    el.removeEventListener('paste', onPlainTextPaste);
    el.removeEventListener('input', onTextInput);
    el.removeEventListener('blur', finishTextEdit);
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.removeAttribute('data-knight-editing-text');
    state.editingText = null;
    state.savedTextRange = null;
    recordState();
    syncSelectionBox();
    setStatus(state.dirty ? '已修改，记得保存' : '点击选择 · 拖动移动 · 双击改字', state.dirty ? 'dirty' : '');
  }

  function onPlainTextPaste(event) {
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData).getData('text/plain');
    try { document.execCommand('insertText', false, text); }
    catch (err) {
      const selection = window.getSelection();
      if (!selection || !selection.rangeCount) return;
      selection.deleteFromDocument();
      selection.getRangeAt(0).insertNode(document.createTextNode(text));
    }
  }

  function onTextInput() {
    markDirty();
    growTextBoxToFit(state.editingText);
    saveDraft();
    syncSelectionBox();
  }

  function growTextBoxToFit(el) {
    if (!el) return;
    const extra = el.scrollHeight - el.clientHeight;
    if (extra > 1) {
      el.style.height = Math.ceil(parseFloat(getComputedStyle(el).height) + extra) + 'px';
    }
  }

  function insertEditableLineBreak() {
    const el = state.editingText;
    const selection = window.getSelection();
    if (!el || !selection || !selection.rangeCount ||
        !nodeIsInside(el, selection.getRangeAt(0).commonAncestorContainer)) return;

    // A <br> is a flex/grid item in editable labels, so turn the text box into
    // a normal text flow before inserting a line break.
    if (/^(inline-)?(flex|grid)$/.test(getComputedStyle(el).display)) {
      el.style.display = 'block';
    }

    let inserted = false;
    try { inserted = document.execCommand('insertLineBreak', false, null); }
    catch (err) { /* Use a DOM range when the browser does not support this command. */ }
    if (!inserted) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const br = document.createElement('br');
      range.insertNode(br);
      range.setStartAfter(br);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }

    onTextInput();
  }

  function placeCaretAtEnd(el) {
    el.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function onToolbarClick(event) {
    const button = event.target.closest('button');
    if (!button) return;
    event.preventDefault();
    if (button.disabled) return;

    const color = button.getAttribute('data-editor-color');
    if (color) {
      applyColor(color, true);
      return;
    }

    const action = button.getAttribute('data-editor-action');
    if (action === 'save') save();
    if (action === 'undo') undo();
    if (action === 'redo') redo();
    if (action === 'color-menu') toggleColorMenu();
    if (action === 'apply-color') applyDraftColor();

    const command = button.getAttribute('data-editor-command');
    if (command === 'bold') toggleBold();

    const align = button.getAttribute('data-editor-align');
    if (align) applyStyle('textAlign', align);
  }

  function onFontSizeChange() {
    const value = Math.max(10, Math.min(180, parseInt(ui.sizeInput.value, 10) || 14));
    ui.sizeInput.value = String(value);
    applyStyle('fontSize', value + 'px');
  }

  function onLineHeightChange() {
    applyStyle('lineHeight', ui.lineHeightSelect.value);
  }

  function onHueInput() {
    setDraftColor({ ...state.colorDraft, hue: Number(ui.colorHue.value) });
  }

  function updateColorPoint(event) {
    const rect = ui.colorField.getBoundingClientRect();
    setDraftColor({
      ...state.colorDraft,
      saturation: clampUnit((event.clientX - rect.left) / rect.width),
      value: clampUnit(1 - (event.clientY - rect.top) / rect.height)
    });
  }

  function moveColorPoint(key, coarse) {
    const offset = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]
    }[key];
    if (!offset) return false;
    const { hue, saturation, value } = state.colorDraft;
    const step = coarse ? 0.1 : 0.01;
    setDraftColor({
      hue, saturation: clampUnit(saturation + offset[0] * step),
      value: clampUnit(value + offset[1] * step)
    });
    return true;
  }

  function clampUnit(n) {
    return Math.max(0, Math.min(1, n));
  }

  function onHexInput() {
    const color = normalizeHex(ui.colorInput.value);
    ui.colorInput.setAttribute('aria-invalid', String(!color));
    ui.colorApply.disabled = !color;
    if (color) setDraftColor(hexToHsv(color), false);
  }

  function applyDraftColor() {
    const color = normalizeHex(ui.colorInput.value);
    if (color) applyColor(color, true);
  }

  function applyColor(color, closeAfterApply) {
    if (!state.selected) return;
    applyStyle(isSvgText(state.selected) ? 'fill' : 'color', color);
    if (closeAfterApply) closeColorMenu(true);
  }

  function toggleColorMenu() {
    if (!state.selected) {
      showToast('先选中一个元素');
      return;
    }
    if (isColorMenuOpen()) {
      closeColorMenu(true);
      return;
    }
    setDraftColor(hexToHsv(ui.colorButton.style.getPropertyValue('--current-color') || '#111216'));
    ui.colorMenu.hidden = false;
    ui.colorMenu.classList.add('is-open');
    ui.toolbar.classList.add('is-color-open');
    ui.colorButton.setAttribute('aria-expanded', 'true');
    positionColorMenu();
  }

  function closeColorMenu(restoreFocus = false) {
    if (restoreFocus && ui.colorMenu.contains(document.activeElement)) {
      ui.colorButton.focus({ preventScroll: true });
    }
    ui.colorMenu.hidden = true;
    ui.colorMenu.classList.remove('is-open');
    ui.toolbar.classList.remove('is-color-open');
    ui.colorButton.setAttribute('aria-expanded', 'false');
  }

  function isColorMenuOpen() {
    return ui.colorMenu && ui.colorMenu.classList.contains('is-open');
  }

  function positionColorMenu() {
    if (!isColorMenuOpen()) return;
    ui.colorMenu.style.setProperty('--panel-shift', '0px');
    const { left, right, top } = ui.colorMenu.getBoundingClientRect();
    const shift = Math.max(8 - left, Math.min(0, innerWidth - 8 - right));
    ui.colorMenu.style.setProperty('--panel-shift', shift + 'px');
    ui.colorMenu.style.maxHeight = Math.max(1, innerHeight - top - 8) + 'px';
  }

  function toggleBold() {
    if (state.editingText) {
      if (toggleInlineBoldSelection()) return;
      showToast('先选中要加粗的文字');
      return;
    }
    const el = state.selected;
    if (!el) return;
    const weight = parseInt(getComputedStyle(el).fontWeight, 10) || 400;
    applyStyle('fontWeight', weight >= 700 ? '400' : '800');
  }

  function toggleInlineBoldSelection() {
    const context = getTextSelectionContext();
    if (!context) return false;
    if (unwrapInlineBoldSelection(context)) {
      commitInlineFormat(context.root, '已取消选中文字加粗');
      return true;
    }
    const { root } = context;
    try { document.execCommand('styleWithCSS', false, false); } catch (err) {}
    const applied = document.execCommand('bold', false, null);
    if (!applied) return false;
    commitInlineFormat(root, '已加粗选中文字');
    return true;
  }

  function commitInlineFormat(root, message) {
    normalizeBoldMarkup(root);
    saveCurrentTextRange();
    recordState();
    syncToolbarFromSelection();
    syncSelectionBox();
    setStatus(message, 'dirty');
  }

  function normalizeBoldMarkup(root) {
    root.querySelectorAll('b').forEach(node => {
      const strong = document.createElement('strong');
      while (node.firstChild) strong.appendChild(node.firstChild);
      node.replaceWith(strong);
    });
    root.querySelectorAll('strong').forEach(node => {
      if (!(node.textContent || '').length) node.remove();
    });
    root.normalize();
  }

  function unwrapInlineBoldSelection(context) {
    const { root, range } = context;
    const bold = commonBoldAncestor(root, range);
    if (!bold || bold === root) return false;

    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(bold);
    beforeRange.setEnd(range.startContainer, range.startOffset);

    const afterRange = document.createRange();
    afterRange.selectNodeContents(bold);
    afterRange.setStart(range.endContainer, range.endOffset);

    const before = beforeRange.cloneContents();
    const selected = range.cloneContents();
    const after = afterRange.cloneContents();
    const startMarker = document.createTextNode('');
    const endMarker = document.createTextNode('');
    const replacement = [];

    if (hasFragmentContent(before)) {
      const beforeBold = bold.cloneNode(false);
      beforeBold.appendChild(before);
      replacement.push(beforeBold);
    }
    replacement.push(startMarker);
    while (selected.firstChild) {
      const child = selected.firstChild;
      selected.removeChild(child);
      replacement.push(child);
    }
    replacement.push(endMarker);
    if (hasFragmentContent(after)) {
      const afterBold = bold.cloneNode(false);
      afterBold.appendChild(after);
      replacement.push(afterBold);
    }

    bold.replaceWith(...replacement);
    const nextRange = document.createRange();
    nextRange.setStartAfter(startMarker);
    nextRange.setEndBefore(endMarker);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(nextRange);
    startMarker.remove();
    endMarker.remove();
    return true;
  }

  function commonBoldAncestor(root, range) {
    const startBold = closestBold(range.startContainer, root);
    const endBold = closestBold(range.endContainer, root);
    return startBold && startBold === endBold ? startBold : null;
  }

  function closestBold(node, root) {
    let el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el && el !== root.parentElement) {
      if (el.matches && el.matches('strong,b')) return el;
      if (el === root) break;
      el = el.parentElement;
    }
    return null;
  }

  function hasFragmentContent(fragment) {
    return !!(fragment && fragment.childNodes.length && (fragment.textContent || '').length);
  }

  function getTextSelectionContext() {
    return getLiveTextSelectionContext() || getSavedTextSelectionContext();
  }

  function getLiveTextSelectionContext() {
    const root = state.editingText || (isTextEditable(state.selected) ? state.selected : null);
    if (!root) return null;
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (range.collapsed) return null;
    if (!nodeIsInside(root, range.startContainer) || !nodeIsInside(root, range.endContainer)) return null;
    return { root, range };
  }

  function getSavedTextSelectionContext() {
    const root = state.editingText || (isTextEditable(state.selected) ? state.selected : null);
    const range = state.savedTextRange;
    if (!root || !range || range.collapsed) return null;
    if (!nodeIsInside(root, range.startContainer) || !nodeIsInside(root, range.endContainer)) return null;
    return { root, range };
  }

  function saveCurrentTextRange() {
    const context = getLiveTextSelectionContext();
    if (context) state.savedTextRange = context.range.cloneRange();
  }

  function nodeIsInside(root, node) {
    if (!root || !node) return false;
    if (node === root) return true;
    const element = node.nodeType === 1 ? node : node.parentElement;
    return !!(element && (element === root || root.contains(element)));
  }

  function applyStyle(property, value) {
    const el = state.selected;
    if (!el) {
      showToast('先选中一个元素');
      return;
    }
    finishTextEdit();
    el.style[property] = value;
    if (property === 'lineHeight') growTextBoxToFit(el);
    markDirty();
    recordState();
    syncToolbarFromSelection();
    syncSelectionBox();
  }

  function syncToolbarFromSelection() {
    const el = state.selected;
    const has = !!el;
    ui.toolbar.querySelectorAll('[data-editor-command], [data-editor-align], .knight-editor-font-size, .knight-editor-line-height, .knight-editor-color-button, .knight-editor-color')
      .forEach(control => { control.disabled = !has; });
    if (!has) {
      closeColorMenu();
      ui.sizeInput.value = '32';
      ui.lineHeightSelect.value = '';
      setCurrentColor('#111216');
      return;
    }
    const computed = getComputedStyle(el);
    ui.sizeInput.value = String(Math.round(parseFloat(computed.fontSize) || 32));
    ui.lineHeightSelect.value = el.style.lineHeight || '';
    setCurrentColor(colorToHex(isSvgText(el) ? computed.fill : computed.color) || '#111216');
    const weight = parseInt(computed.fontWeight, 10) || 400;
    ui.toolbar.querySelector('[data-editor-command="bold"]').classList.toggle('is-active', weight >= 700);
    ui.toolbar.querySelectorAll('[data-editor-align]').forEach(button => {
      button.classList.toggle('is-active', button.getAttribute('data-editor-align') === computed.textAlign);
    });
  }

  function cloneText() {
    const el = state.selected;
    if (!canCloneText(el)) return;
    finishTextEdit();
    let clone;
    if (isSvgText(el)) {
      clone = el.cloneNode(true);
      el.after(clone);
      const box = objectBox(clone);
      setSvgBox(clone, box, { ...box, left: box.left + 18, top: box.top + 18 });
    } else {
      const slide = el.closest('.slide');
      const rect = el.getBoundingClientRect();
      const stage = slide.getBoundingClientRect();
      const computed = getComputedStyle(el);
      clone = document.createElement('div');
      clone.setAttribute('data-edit-text', 'true');
      clone.append(...Array.from(el.childNodes, node => node.cloneNode(true)));
      for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing',
        'lineHeight', 'textAlign', 'color', 'whiteSpace']) clone.style[prop] = computed[prop];
      slide.append(clone);
      Object.assign(clone.style, { position: 'absolute', margin: '0', zIndex: '21', boxSizing: 'border-box' });
      setElementBox(clone, {
        left: Math.max(0, Math.min(rect.left - stage.left + 18, stage.width - rect.width)),
        top: Math.max(0, Math.min(rect.top - stage.top + 18, stage.height - rect.height)),
        width: rect.width, height: rect.height
      });
    }
    clone.removeAttribute('id');
    clone.removeAttribute('data-knight-edit-id');
    clone.removeAttribute('data-knight-edit-selected');
    clone.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'));
    scrubTransient(clone);
    selectElement(clone);
    markDirty();
    recordState();
    showToast('已克隆文字');
  }

  function canDeleteObject(el) {
    return !!el && el.isConnected && !isExcluded(el) && !!el.closest('.slide.is-active');
  }

  function deleteSelectedObject() {
    const el = state.selected;
    if (!canDeleteObject(el)) return;
    clearSelection();
    if (isTableCell(el)) {
      el.replaceChildren();
      showToast('已清空单元格，可撤销');
    } else {
      findFlowPlaceholder(el)?.remove();
      el.remove();
      showToast('已删除对象，可撤销');
    }
    recordState();
  }

  function colorToHex(color) {
    const match = String(color || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!match) return '';
    return '#' + [match[1], match[2], match[3]].map(part => {
      const hex = Math.max(0, Math.min(255, parseInt(part, 10))).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    }).join('');
  }

  function setCurrentColor(color) {
    const value = normalizeHex(color) || '#111216';
    setDraftColor(hexToHsv(value));
    ui.colorButton.style.setProperty('--current-color', value);
    ui.toolbar.querySelectorAll('[data-editor-color]').forEach(button => {
      const active = button.dataset.editorColor === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function normalizeHex(color) {
    const value = '#' + String(color || '').trim().toLowerCase().replace(/^#/, '');
    const short = value.match(/^#([0-9a-f]{3})$/i);
    if (short) {
      return '#' + short[1].split('').map(ch => ch + ch).join('').toLowerCase();
    }
    return /^#[0-9a-f]{6}$/i.test(value) ? value : '';
  }

  function setDraftColor(hsv, updateInput = true) {
    state.colorDraft = hsv;
    const hex = hsvToHex(hsv);
    ui.colorHue.value = Math.round(hsv.hue) % 360;
    ui.colorMenu.style.setProperty('--picker-hue', hsv.hue);
    ui.colorMenu.style.setProperty('--picker-s', (hsv.saturation * 100) + '%');
    ui.colorMenu.style.setProperty('--picker-v', ((1 - hsv.value) * 100) + '%');
    ui.colorMenu.style.setProperty('--picker-color', hex);
    if (updateInput) ui.colorInput.value = hex.toUpperCase();
    ui.colorInput.setAttribute('aria-invalid', 'false');
    ui.colorApply.disabled = false;
  }

  function hexToHsv(hex) {
    const [red, green, blue] = hex.slice(1).match(/../g).map(part => parseInt(part, 16) / 255);
    const value = Math.max(red, green, blue);
    const delta = value - Math.min(red, green, blue);
    let sector = 0;
    if (delta && value === red) sector = (green - blue) / delta;
    else if (delta && value === green) sector = 2 + (blue - red) / delta;
    else if (delta) sector = 4 + (red - green) / delta;
    return { hue: (sector * 60 + 360) % 360, saturation: value ? delta / value : 0, value };
  }

  function hsvToHex({ hue, saturation, value }) {
    const sector = hue / 60;
    const c = value * saturation;
    const x = c * (1 - Math.abs(sector % 2 - 1));
    const rgb = [[c,x,0], [x,c,0], [0,c,x], [0,x,c], [x,0,c], [c,0,x]][Math.floor(sector)];
    return '#' + rgb.map(n => Math.round((n + value - c) * 255).toString(16).padStart(2, '0')).join('');
  }

  function captureSlides() {
    return Array.from(deck.querySelectorAll('.slide')).map(slide => sanitizeSlideHTML(slide));
  }

  function sanitizeSlideHTML(slide) {
    const clone = slide.cloneNode(true);
    scrubTransient(clone);
    return clone.innerHTML;
  }

  function applySlides(snapshot) {
    const slides = Array.from(deck.querySelectorAll('.slide'));
    snapshot.forEach((html, index) => {
      if (slides[index]) slides[index].innerHTML = html;
    });
    clearSelection();
  }

  function recordState() {
    const snapshot = captureSlides();
    const current = state.history[state.historyIndex];
    if (current && JSON.stringify(current) === JSON.stringify(snapshot)) return;
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(snapshot);
    state.historyIndex = state.history.length - 1;
    markDirty();
    saveDraft();
    updateToolbarState();
  }

  function undo() {
    finishTextEdit();
    if (state.historyIndex <= 0) return;
    state.historyIndex -= 1;
    applySlides(state.history[state.historyIndex]);
    markDirty();
    saveDraft();
    updateToolbarState();
    showToast('已撤销');
  }

  function redo() {
    finishTextEdit();
    if (state.historyIndex >= state.history.length - 1) return;
    state.historyIndex += 1;
    applySlides(state.history[state.historyIndex]);
    markDirty();
    saveDraft();
    updateToolbarState();
    showToast('已重做');
  }

  function markDirty() {
    state.dirty = true;
    state.editRevision++;
    setStatus('已修改，记得保存', 'dirty');
  }

  function updateToolbarState() {
    ui.undoButton.disabled = state.historyIndex <= 0;
    ui.redoButton.disabled = state.historyIndex >= state.history.length - 1;
  }

  function setStatus(text, tone) {
    ui.status.textContent = text;
    ui.status.classList.toggle('is-dirty', tone === 'dirty');
    ui.status.classList.toggle('is-saved', tone === 'saved');
  }

  function saveDraft() {
    try {
      localStorage.setItem(draftKey, JSON.stringify({
        updatedAt: Date.now(),
        slides: captureSlides()
      }));
    } catch (err) {}
  }

  function clearDraft() {
    try { localStorage.removeItem(draftKey); } catch (err) {}
  }

  function maybeOfferDraftRestore() {
    let draft;
    try { draft = JSON.parse(localStorage.getItem(draftKey) || 'null'); }
    catch (err) { draft = null; }
    if (!draft || !Array.isArray(draft.slides)) return;
    const current = captureSlides();
    if (JSON.stringify(current) === JSON.stringify(draft.slides)) return;
    const restore = window.confirm('检测到上次未保存的编辑草稿，是否恢复？');
    if (restore) {
      applySlides(draft.slides);
      state.history = [draft.slides];
      state.historyIndex = 0;
      state.dirty = true;
      setStatus('已恢复草稿，记得保存', 'dirty');
    } else {
      clearDraft();
    }
  }

  async function save() {
    if (state.saving) return { pending: true };
    finishTextEdit();
    state.saving = true;
    const revision = state.editRevision;
    setStatus('正在保存 HTML…');
    try {
      const html = serializeDocument();
      let method;
      let message;
      if (canWriteSource) {
        await writeSourceHtml(html);
        method = 'file';
        message = '已保存到 ' + sourceName;
      } else {
        downloadHtml(html, suggestedFileName());
        method = 'download';
        message = document.documentElement.hasAttribute('data-knight-standalone')
          ? '已下载修改后的 HTML'
          : '已下载修改后的 HTML，请放回原文件夹使用';
      }
      if (state.editRevision === revision) afterSave(message);
      else showToast('已保存刚才的版本，之后的修改待保存');
      return { method };
    } catch (error) {
      if (state.dirty) saveDraft();
      setStatus(state.dirty ? '有未保存修改' : '保存失败', 'dirty');
      if (error.name === 'NotFoundError') sourceHandle = null;
      const message = error.name === 'AbortError' ? '已取消保存，修改仍在当前页面' :
        error.name === 'NotAllowedError' ? '未授权写入，修改仍在当前页面' :
        error.message || '无法保存 HTML，请重试';
      showToast(message);
      return { failed: true };
    } finally {
      state.saving = false;
    }
  }

  async function writeSourceHtml(html) {
    await sourceHandleReady;
    let handle = sourceHandle;
    if (handle) {
      // A handle can survive reload even when its permission needs renewal.
      const readWrite = { mode: 'readwrite' };
      if (typeof handle.queryPermission === 'function' &&
          await handle.queryPermission(readWrite) !== 'granted' &&
          await handle.requestPermission(readWrite) !== 'granted') {
        throw new DOMException('Write permission not granted', 'NotAllowedError');
      }
    } else {
      showToast('请选择当前打开的 ' + sourceName);
      [handle] = await window.showOpenFilePicker({
        id: 'knight-deck-source',
        ...(sourcePickerLocation ? { startIn: sourcePickerLocation } : {}),
        types: [{ description: 'HTML 演示文稿', accept: { 'text/html': ['.html', '.htm'] } }]
      });
    }
    if (!handle || handle.name !== sourceName) {
      throw new Error('请选择当前打开的 ' + sourceName);
    }
    const original = document.createElement('template');
    original.innerHTML = await (await handle.getFile()).text();
    const title = original.content.querySelector('title')?.textContent.trim() || '';
    const currentTitle = document.querySelector('title')?.textContent.trim() || '';
    const originalDeck = original.content.querySelector('.deck');
    if (!originalDeck || title !== currentTitle ||
        originalDeck.querySelectorAll('.slide').length !== deck.querySelectorAll('.slide').length) {
      sourceHandle = null;
      throw new Error('所选文件与当前演示不匹配，请选择原 HTML 文件');
    }
    let rememberHandle;
    if (sourceHandle !== handle) {
      sourcePickerLocation = sourceHandle = handle;
      rememberHandle = accessSourceHandle(handle);
    }
    const writable = await handle.createWritable();
    try {
      await writable.write(html);
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch (abortError) {}
      throw error;
    }
    await rememberHandle;
  }

  async function accessSourceHandle(handle) {
    try {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('knight-html-ppt-source-files', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('handles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('File handle database is blocked'));
      });
      try {
        return await new Promise((resolve, reject) => {
          const transaction = db.transaction('handles', handle ? 'readwrite' : 'readonly');
          const store = transaction.objectStore('handles');
          const request = handle ? store.put(handle, location.pathname) : store.get(location.pathname);
          transaction.oncomplete = () => resolve(handle ? null : request.result);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    } catch (error) {
      return null;
    }
  }

  function afterSave(message) {
    state.dirty = false;
    clearDraft();
    setStatus(message, 'saved');
    showToast(message);
  }

  function suggestedFileName() {
    const currentFile = location.pathname.split('/').pop();
    const source = currentFile && /\.html?$/i.test(currentFile)
      ? decodeURIComponent(currentFile).replace(/\.html?$/i, '')
      : document.title || 'deck';
    const title = source.trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 80) || 'deck';
    return title.replace(/-edited$/i, '') + '-edited.html';
  }

  function downloadHtml(html, name) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function serializeDocument() {
    const clone = document.documentElement.cloneNode(true);
    clone.classList.remove('knight-editor-active', 'knight-editor-has-selection');
    const body = clone.querySelector('body');
    if (body) body.classList.remove('knight-editor-active', 'knight-editor-has-selection');

    clone.querySelectorAll([
      '.knight-editor-ui',
      '[data-knight-editor-asset]',
      '[data-knight-export-ui]',
      '.progress-bar',
      '.notes-overlay',
      '.overview',
      '.page-navigator',
      '.page-nav-hotspot',
      'script[src*="/assets/animations/fx/"]',
      'script[src*="\\\\assets\\\\animations\\\\fx\\\\"]',
      'style[data-overview-style]',
      'style[data-page-nav-style]',
      'style[data-page-navigator-style]'
    ].join(',')).forEach(node => node.remove());

    scrubTransient(clone);
    return '<!DOCTYPE html>\n' + clone.outerHTML;
  }

  function scrubTransient(root) {
    root.querySelectorAll('[data-knight-edit-id], [data-knight-edit-selected], [data-knight-editing-text], [contenteditable]')
      .forEach(node => {
        node.removeAttribute('data-knight-edit-id');
        node.removeAttribute('data-knight-edit-selected');
        node.removeAttribute('data-knight-editing-text');
        node.removeAttribute('contenteditable');
        node.removeAttribute('spellcheck');
      });
  }

  function showToast(message) {
    ui.toast.textContent = message;
    ui.toast.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => ui.toast.classList.remove('is-visible'), 2200);
  }
})();
