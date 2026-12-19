#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { pack } = require('../assets/exporter');

function requirePlaywright() {
  try {
    return require('playwright');
  } catch (err) {
    const bundled = process.env.CODEX_BUNDLED_NODE_MODULES ||
      'C:\\Users\\windx\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules';
    const pnpmDir = path.join(bundled, '.pnpm');
    if (!fs.existsSync(pnpmDir)) throw err;
    const entry = fs.readdirSync(pnpmDir).find(name => /^playwright@\d/.test(name));
    if (!entry) throw err;
    return require(path.join(pnpmDir, entry, 'node_modules', 'playwright'));
  }
}

const { chromium } = requirePlaywright();

const root = path.resolve(__dirname, '..');
const runtimeUrl = pathToFileURL(path.join(root, 'assets', 'runtime.js')).href;
const baseUrl = pathToFileURL(path.join(root, 'assets', 'base.css')).href;
const themeUrl = pathToFileURL(path.join(root, 'assets', 'themes', 'corporate-clean.css')).href;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knight-editor-test-'));
  const htmlPath = path.join(tmp, 'index.html');
  fs.writeFileSync(htmlPath, `<!doctype html>
<html lang="zh-CN" data-theme="corporate-clean" data-themes="corporate-clean" data-theme-base="${pathToFileURL(path.join(root, 'assets', 'themes')).href}/">
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="${baseUrl}">
  <link rel="stylesheet" id="theme-link" href="${themeUrl}">
  <style>
    .slide { padding: 80px 100px; }
    .card { width: 420px; }
    .nested-wrap { position: relative; width: 520px; padding: 20px; margin-top: 18px; border: 1px solid rgba(0,0,0,.08); }
    .nested-wrap .lede { margin: 0; }
    .custom-panel { width: 420px; padding: 20px; border: 1px solid rgba(0,0,0,.08); }
    .flex-caption { display: flex; align-items: center; width: 420px; height: 25px; margin: 8px 0; }
  </style>
</head>
<body>
<div class="deck">
  <section class="slide" data-title="测试页">
    <h1 class="h1" id="title">原始标题</h1>
    <p class="lede" id="lede">原始说明文本</p>
    <p class="lede" id="partial-text">局部加粗能力测试</p>
    <p class="flex-caption" id="flex-caption">单日处理记录总量</p>
    <div class="nested-wrap" id="nested-wrap"><p class="lede" id="nested-text">嵌套文本</p></div>
    <div class="card" id="card"><strong>42</strong><span>指标卡</span></div>
    <div class="custom-panel" id="custom-panel" data-edit-group="true"><b id="group-bold">可编辑指标</b></div>
    <div id="locked-decoration" data-edit-lock="true"><span id="locked-text">装饰文字</span></div>
    <div class="slide-fx" data-edit-lock="true"></div>
    <div class="deck-footer"><span>Footer</span><span class="slide-number" data-current="1" data-total="1"></span></div>
    <aside class="notes"><p>notes</p></aside>
  </section>
  <section class="slide" data-title="第二页">
    <h2 class="h2" id="second-title">第二页</h2>
    <p class="lede">用于验证编辑模式下的翻页。</p>
    <div class="deck-footer"><span>Footer</span><span class="slide-number" data-current="2" data-total="2"></span></div>
    <aside class="notes"><p>notes 2</p></aside>
  </section>
</div>
<script src="${runtimeUrl}"></script>
</body>
</html>`, 'utf8');

  const prepared = await pack(fs.readFileSync(htmlPath, 'utf8'), pathToFileURL(htmlPath), fs.promises.readFile, 'prepare');
  fs.writeFileSync(htmlPath, prepared.html, 'utf8');
  fs.writeFileSync(path.join(tmp, prepared.resourceName), prepared.resources);

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await page.exposeFunction('readSourceFixture', () => fs.readFileSync(htmlPath, 'utf8'));
  await page.exposeFunction('writeSourceFixture', html => fs.writeFileSync(htmlPath, html, 'utf8'));
  await page.addInitScript(() => {
    window.__savePickerCount = 0;
    window.__writeCount = 0;
    window.showOpenFilePicker = async () => {
      window.__savePickerCount++;
      return [{
        name: 'index.html',
        getFile: async () => new File([await window.readSourceFixture()], 'index.html'),
        createWritable: async () => {
          let pending;
          return {
            write: async html => { pending = html; },
            close: async () => { await window.writeSourceFixture(pending); window.__writeCount++; }
          };
        }
      }];
    };
  });

  await page.goto(pathToFileURL(htmlPath).href);
  await page.waitForFunction(() => window.KnightDeckEditor && typeof window.KnightDeckEditor.enter === 'function', null, { timeout: 5000 });

  await page.keyboard.press('v');
  assert(await page.evaluate(() => document.body.classList.contains('knight-editor-active')), 'V should enter editor mode');
  assert(await page.locator('.knight-editor-toolbar').isVisible(), 'toolbar should be visible in editor mode');
  const toolbarTextFit = await page.evaluate(() => {
    const toolbar = document.querySelector('.knight-editor-toolbar');
    const before = getComputedStyle(toolbar, '::before');
    const status = document.querySelector('.knight-editor-status');
    return {
      beforeWhiteSpace: before.whiteSpace,
      beforeFlexShrink: before.flexShrink,
      statusText: status.textContent,
      statusWhiteSpace: getComputedStyle(status).whiteSpace,
      statusClientWidth: status.clientWidth,
      statusScrollWidth: status.scrollWidth
    };
  });
  assert(toolbarTextFit.beforeWhiteSpace === 'nowrap', 'editor badge should not wrap');
  assert(toolbarTextFit.beforeFlexShrink === '0', 'editor badge should not shrink into two lines');
  assert(toolbarTextFit.statusText.includes('双击改字'), 'toolbar status should show the complete double-click hint');
  assert(toolbarTextFit.statusWhiteSpace === 'nowrap', 'toolbar status should stay on one line');
  assert(toolbarTextFit.statusScrollWidth <= toolbarTextFit.statusClientWidth + 1, 'toolbar status should not be ellipsized');

  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => location.hash === '#/2');
  assert(await page.evaluate(() => document.querySelectorAll('.slide')[1].classList.contains('is-active')), 'ArrowRight should navigate while editor is active but not editing text');
  await page.waitForTimeout(420);
  await page.mouse.wheel(0, -220);
  await page.waitForFunction(() => location.hash === '#/1');
  assert(await page.evaluate(() => document.querySelectorAll('.slide')[0].classList.contains('is-active')), 'mouse wheel should navigate while editor is active but not editing text');

  await page.click('#lede');
  assert(await page.evaluate(() => document.querySelector('#lede').hasAttribute('data-knight-edit-selected')), 'click should select lede text');

  const primaryKey = process.platform === 'darwin' ? 'Meta' : 'Control';
  const clonedText = page.locator('.deck > .slide.is-active > [data-edit-text]');
  const actions = page.getByRole('group', { name: '所选对象操作' });
  assert(await actions.isVisible(), 'selected text should show contextual actions');
  assert(await page.locator('.knight-editor-toolbar [data-editor-action="clone"]').count() === 0, 'clone should be outside the toolbar');
  await actions.getByRole('button', { name: '克隆文字' }).click();
  assert(await clonedText.count() === 1, 'click should clone text as a separate object');
  await actions.getByRole('button', { name: '删除对象' }).click();
  assert(await clonedText.count() === 0, 'delete button should remove the selected clone');
  await page.keyboard.press(primaryKey + '+z');
  assert(await clonedText.count() === 1, 'undo should restore the deleted object');
  await page.keyboard.press(primaryKey + '+Shift+z');
  assert(await clonedText.count() === 0, 'redo should remove the object again');
  await page.click('#lede');
  await page.keyboard.press(primaryKey + '+c');
  assert(await clonedText.count() === 1, 'copy shortcut should clone a selected text object');
  await page.keyboard.press('Delete');
  assert(await clonedText.count() === 0, 'Delete should remove the selected clone');
  await page.dblclick('#lede');
  assert(!await actions.isVisible(), 'object actions should hide while editing text');
  await page.keyboard.press(primaryKey + '+c');
  assert(await clonedText.count() === 0, 'copy shortcut should stay native while editing text');
  await page.keyboard.press('Escape');

  await page.locator('#custom-panel').click({ position: { x: 5, y: 5 } });
  assert(await page.evaluate(() => document.querySelector('#custom-panel').hasAttribute('data-knight-edit-selected')), 'clicking group padding should select custom editable group');
  await page.dblclick('#group-bold');
  assert(await page.evaluate(() => document.querySelector('#group-bold').getAttribute('contenteditable') === 'true'), 'bold text inside custom group should be editable');
  await page.click('#locked-text');
  assert(await page.evaluate(() => !document.querySelector('#locked-text').hasAttribute('data-knight-edit-selected')), 'decorative locked child should stay excluded');

  await page.dblclick('#flex-caption');
  await page.evaluate(() => {
    const el = document.querySelector('#flex-caption');
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press('Enter');
  await page.keyboard.type('第二行');
  const multiline = await page.evaluate(() => {
    const el = document.querySelector('#flex-caption');
    const last = el.lastChild;
    const range = document.createRange();
    range.selectNodeContents(last);
    return {
      html: el.innerHTML,
      display: getComputedStyle(el).display,
      height: el.getBoundingClientRect().height,
      secondLineTop: range.getBoundingClientRect().top,
      firstLineTop: el.getBoundingClientRect().top
    };
  });
  assert(multiline.html.includes('<br>') && multiline.html.includes('第二行'), 'Enter should insert a persistent line break');
  assert(multiline.display === 'block', 'flex text should become a normal text flow when a line break is added');
  assert(multiline.secondLineTop > multiline.firstLineTop + 12, 'text after Enter should appear on a new line');
  assert(multiline.height > 25, 'a fixed-height text box should grow to reveal the new line');
  await page.keyboard.press('Escape');
  await page.click('#flex-caption');
  await page.selectOption('.knight-editor-line-height', '1.6');
  assert(await page.evaluate(() => document.querySelector('#flex-caption').style.lineHeight) === '1.6', 'line spacing control should update the selected text block');
  assert(await page.inputValue('.knight-editor-line-height') === '1.6', 'line spacing control should reflect the selected value');

  await page.dblclick('#partial-text');
  await page.evaluate(() => {
    const el = document.querySelector('#partial-text');
    el.focus();
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text, 2);
    range.setEnd(text, 6);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.click('[data-editor-command="bold"]');
  const partialBoldByButton = await page.evaluate(() => {
    const el = document.querySelector('#partial-text');
    return {
      html: el.innerHTML,
      fontWeight: el.style.fontWeight,
      contenteditable: el.getAttribute('contenteditable'),
      activeId: document.activeElement && document.activeElement.id
    };
  });
  assert(partialBoldByButton.html === '局部<strong>加粗能力</strong>测试', 'bold button should apply to the selected text only');
  assert(!partialBoldByButton.fontWeight, 'partial bold should not set font-weight on the whole text block');
  assert(partialBoldByButton.contenteditable === 'true', `text edit should remain active after toolbar bold, got active=${partialBoldByButton.activeId} contenteditable=${partialBoldByButton.contenteditable}`);

  await page.evaluate(() => {
    const el = document.querySelector('#partial-text');
    el.focus();
    const text = el.querySelector('strong').firstChild;
    const range = document.createRange();
    range.selectNodeContents(text);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const beforeButtonUnbold = await page.evaluate(() => {
    const selection = window.getSelection();
    return {
      text: selection.toString(),
      anchorParent: selection.anchorNode && selection.anchorNode.parentElement && selection.anchorNode.parentElement.tagName,
      focusParent: selection.focusNode && selection.focusNode.parentElement && selection.focusNode.parentElement.tagName,
      contenteditable: document.querySelector('#partial-text').getAttribute('contenteditable')
    };
  });
  assert(beforeButtonUnbold.text === '加粗能力', `test should select bold text before toggling off, got ${JSON.stringify(beforeButtonUnbold)}`);
  await page.click('[data-editor-command="bold"]');
  const partialUnboldByButton = await page.evaluate(() => document.querySelector('#partial-text').innerHTML);
  assert(partialUnboldByButton === '局部加粗能力测试', `bold button should remove bold from an already-bold text selection, got ${partialUnboldByButton}`);

  await page.evaluate(() => {
    const el = document.querySelector('#partial-text');
    el.focus();
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text, 6);
    range.setEnd(text, 8);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+B' : 'Control+B');
  const partialBoldByShortcut = await page.evaluate(() => document.querySelector('#partial-text').innerHTML);
  assert(partialBoldByShortcut.includes('<strong>测试</strong>'), 'Ctrl+B should apply bold to the selected text only');

  await page.evaluate(() => {
    const el = document.querySelector('#partial-text');
    el.focus();
    const text = el.querySelector('strong').firstChild;
    const range = document.createRange();
    range.selectNodeContents(text);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+B' : 'Control+B');
  const partialUnboldByShortcut = await page.evaluate(() => document.querySelector('#partial-text').innerHTML);
  assert(partialUnboldByShortcut === '局部加粗能力测试', 'Ctrl+B should remove bold from an already-bold text selection');

  await page.keyboard.press('Escape');
  await page.click('#lede');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+B' : 'Control+B');
  const blockBoldByShortcut = await page.evaluate(() => document.querySelector('#lede').style.fontWeight);
  assert(blockBoldByShortcut === '800' || blockBoldByShortcut === 'bold' || Number(blockBoldByShortcut) >= 700, 'Ctrl+B should bold the selected whole element when not editing text');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+B' : 'Control+B');
  const blockUnboldByShortcut = await page.evaluate(() => document.querySelector('#lede').style.fontWeight);
  assert(blockUnboldByShortcut === '400' || blockUnboldByShortcut === 'normal' || Number(blockUnboldByShortcut) < 700, 'Ctrl+B should remove whole-element bold when pressed again');

  await page.fill('.knight-editor-font-size', '44');
  await page.dispatchEvent('.knight-editor-font-size', 'change');
  await page.click('[data-editor-command="bold"]');
  await page.click('[data-editor-align="center"]');
  const styled = await page.evaluate(() => {
    const el = document.querySelector('#lede');
    return {
      fontSize: el.style.fontSize,
      fontWeight: el.style.fontWeight,
      textAlign: el.style.textAlign
    };
  });
  assert(styled.fontSize === '44px', 'font size control should update inline font-size');
  assert(styled.fontWeight === '800' || styled.fontWeight === 'bold' || Number(styled.fontWeight) >= 700, 'bold button should update font-weight');
  assert(styled.textAlign === 'center', 'align button should update text-align');

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Z' : 'Control+Z');
  const afterUndo = await page.evaluate(() => document.querySelector('#lede').style.textAlign);
  assert(afterUndo !== 'center', 'Ctrl+Z should undo the last style command');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+Y');
  const afterRedo = await page.evaluate(() => document.querySelector('#lede').style.textAlign);
  assert(afterRedo === 'center', 'Ctrl+Y should redo the last style command');

  await page.click('#lede');
  await page.click('.knight-editor-color-button');
  assert(await page.locator('.knight-editor-color-menu.is-open').isVisible(), 'color button should open the lightweight color palette');
  assert(await page.locator('.knight-editor-color-menu input[type="color"]').count() === 0, 'color picker should stay inside the editor');
  await page.click('[data-editor-color="#2563eb"]');
  const selectedColor = await page.evaluate(() => ({
    color: getComputedStyle(document.querySelector('#lede')).color,
    menuOpen: document.querySelector('.knight-editor-color-menu').classList.contains('is-open')
  }));
  assert(selectedColor.color === 'rgb(37, 99, 235)', 'palette swatch should apply the selected common color');
  assert(!selectedColor.menuOpen, 'palette should close after picking a common color');

  await page.click('.knight-editor-color-button');
  const colorPanel = page.getByRole('group', { name: '文字颜色' });
  const hex = colorPanel.getByRole('textbox', { name: 'HEX 色值' });
  await hex.fill('#oops');
  assert(await colorPanel.getByRole('button', { name: '应用' }).isDisabled(), 'invalid hex cannot be applied');
  await hex.fill('#C42A10');
  assert(await page.locator('#lede').evaluate(el => getComputedStyle(el).color) === 'rgb(37, 99, 235)', 'editing the hex previews the draft without changing the slide');
  await hex.press('Enter');
  assert(await page.locator('#lede').evaluate(el => getComputedStyle(el).color) === 'rgb(196, 42, 16)', 'Enter should apply the hex color');
  await page.keyboard.press(primaryKey + '+z');
  assert(await page.locator('#lede').evaluate(el => getComputedStyle(el).color) === 'rgb(37, 99, 235)', 'undo should restore the previous color');

  const ledeBeforeDrag = await page.locator('#lede').boundingBox();
  const nestedWrapBeforeLedeDrag = await page.locator('#nested-wrap').boundingBox();
  await page.mouse.move(ledeBeforeDrag.x + 8, ledeBeforeDrag.y + 8);
  await page.mouse.down();
  await page.mouse.move(ledeBeforeDrag.x + 70, ledeBeforeDrag.y + 42, { steps: 4 });
  await page.mouse.up();
  const ledeAfterDrag = await page.locator('#lede').boundingBox();
  const nestedWrapAfterLedeDrag = await page.locator('#nested-wrap').boundingBox();
  assert(ledeAfterDrag.x > ledeBeforeDrag.x + 30 && ledeAfterDrag.x < ledeBeforeDrag.x + 110, 'dragging flow text should move the selected element');
  assert(ledeAfterDrag.y > ledeBeforeDrag.y + 15 && ledeAfterDrag.y < ledeBeforeDrag.y + 80, 'dragging flow text should follow the pointer vertically');
  assert(Math.abs(nestedWrapAfterLedeDrag.y - nestedWrapBeforeLedeDrag.y) < 2, 'dragging flow text should not move following elements');

  const cardBefore = await page.locator('#card').boundingBox();
  await page.mouse.click(cardBefore.x + 8, cardBefore.y + 8);
  await page.mouse.move(cardBefore.x + 8, cardBefore.y + 8);
  await page.mouse.down();
  await page.mouse.move(cardBefore.x + 68, cardBefore.y + 50, { steps: 4 });
  await page.mouse.up();
  const cardAfterDrag = await page.evaluate(() => {
    const el = document.querySelector('#card');
    return {
      position: el.style.position,
      left: parseFloat(el.style.left),
      top: parseFloat(el.style.top)
    };
  });
  assert(cardAfterDrag.position === 'absolute', 'dragging should freeze a common block as absolute');
  assert(cardAfterDrag.left > 0 && cardAfterDrag.top > 0, 'dragging should write left/top coordinates');

  const nestedBefore = await page.locator('#nested-text').boundingBox();
  await page.mouse.click(nestedBefore.x + 8, nestedBefore.y + 8);
  await page.mouse.move(nestedBefore.x + 8, nestedBefore.y + 8);
  await page.mouse.down();
  await page.mouse.move(nestedBefore.x + 68, nestedBefore.y + 48, { steps: 4 });
  await page.mouse.up();
  const nestedAfter = await page.locator('#nested-text').boundingBox();
  assert(Number.isFinite(nestedAfter.x) && Number.isFinite(nestedAfter.y), 'dragged nested element should still have a visible bounding box');
  assert(nestedAfter.x > nestedBefore.x + 30 && nestedAfter.x < nestedBefore.x + 120, 'dragging nested element should move horizontally instead of jumping away');
  assert(nestedAfter.y > nestedBefore.y + 15 && nestedAfter.y < nestedBefore.y + 95, 'dragging nested element should move vertically instead of jumping away');

  const cardForResize = await page.locator('#card').boundingBox();
  await page.mouse.click(cardForResize.x + 8, cardForResize.y + 8);
  const cardWidthBefore = await page.evaluate(() => document.querySelector('#card').getBoundingClientRect().width);
  const handle = await page.locator('.knight-editor-handle[data-handle="se"]').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 74, handle.y + 44, { steps: 4 });
  await page.mouse.up();
  const cardWidthAfter = await page.evaluate(() => document.querySelector('#card').getBoundingClientRect().width);
  assert(cardWidthAfter > cardWidthBefore + 20, 'resize handle should increase selected block width');

  await page.dblclick('#lede');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.type('ABC');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  const editedWithCursorKeys = await page.evaluate(() => document.querySelector('#lede').textContent);
  assert(editedWithCursorKeys === 'AC', 'Backspace and arrow keys should work while editing text');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.type('编辑后的说明');
  await page.keyboard.press('Escape');
  assert(await page.evaluate(() => document.querySelector('#lede').textContent.includes('编辑后的说明')), 'double click should allow text editing');

  await page.evaluate(() => {
    const script = document.createElement('script');
    script.src = 'http://127.0.0.1:5187/assets/animations/fx/constellation.js';
    document.head.appendChild(script);
    const style = document.createElement('style');
    style.setAttribute('data-page-navigator-style', 'true');
    style.textContent = '.page-navigator{display:block}';
    document.head.appendChild(style);
  });
  const result = await page.evaluate(() => window.KnightDeckEditor.save());
  assert(result.method === 'file', 'saving a local split deck should update the original HTML');
  const saved = fs.readFileSync(htmlPath, 'utf8');
  assert(!saved.includes('data-knight-standalone='), 'saving should preserve the split deck format');
  assert(saved.includes('src="' + runtimeUrl + '"'), 'saving should preserve the original script reference');
  assert(saved.includes('href="' + baseUrl + '"'), 'saving should preserve the original stylesheet reference');
  assert(saved.includes('编辑后的说明'), 'saved HTML should include edited text');
  assert(saved.includes('第二行') && saved.includes('<br>') && saved.includes('line-height: 1.6'), 'saved HTML should preserve line breaks and line spacing');
  assert(saved.includes('data-knight-flow-placeholder-for'), 'saved HTML should keep invisible flow placeholders for moved flow elements');
  assert(!saved.includes('127.0.0.1'), 'saved HTML should not include local runtime asset URLs');
  assert(!saved.includes('data-page-navigator-style'), 'saved HTML should not include generated page navigator style');
  assert(!saved.includes('knight-editor-toolbar'), 'saved HTML should not include editor toolbar UI');
  assert(!saved.includes('data-knight-edit-selected'), 'saved HTML should not include transient selection markers');
  await page.click('#title');
  await page.fill('.knight-editor-font-size', '48');
  await page.dispatchEvent('.knight-editor-font-size', 'change');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
  await page.waitForFunction(() => window.__writeCount === 2);
  assert(await page.evaluate(() => window.__savePickerCount) === 1, 'the second save should reuse the source file handle');
  assert(fs.readFileSync(htmlPath, 'utf8').includes('font-size: 48px'), 'Ctrl+S should update the same HTML file');

  await page.addInitScript(() => {
    let granted = false;
    window.__permissionRequests = 0;
    const source = {
      name: 'index.html',
      queryPermission: async () => granted ? 'granted' : 'prompt',
      requestPermission: async ({ mode }) => {
        if (mode !== 'readwrite') throw new Error('Restore should request read and write permission');
        window.__permissionRequests++;
        granted = true;
        return 'granted';
      },
      getFile: async () => {
        if (!granted) throw new DOMException('Permission must be renewed first', 'NotAllowedError');
        return new File([await window.readSourceFixture()], 'index.html');
      },
      createWritable: async () => {
        let pending;
        return {
          write: async html => { pending = html; },
          close: async () => { await window.writeSourceFixture(pending); window.__writeCount++; }
        };
      }
    };
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name !== 'knight-html-ppt-source-files') return open(name, version);
      const request = { result: {
        close() {},
        transaction() {
          const transaction = {
            objectStore: () => ({ get: () => ({ result: source }) })
          };
          window.__finishHandleLookup = () => transaction.oncomplete();
          return transaction;
        }
      }};
      queueMicrotask(() => request.onsuccess());
      return request;
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.KnightDeckEditor && window.__finishHandleLookup);
  await page.keyboard.press('v');
  await page.keyboard.press(primaryKey + '+s');
  assert(await page.evaluate(() => window.__savePickerCount) === 0, 'Save should wait for the saved handle to load');
  await page.evaluate(() => window.__finishHandleLookup());
  await page.waitForFunction(() => window.__writeCount === 1);
  assert(await page.evaluate(() => window.__permissionRequests) === 1, 'Save should renew access to the known file');
  assert(await page.evaluate(() => window.__savePickerCount) === 0, 'restoring permission should not require a new file selection');

  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('editor tests passed');
}

main().catch(err => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
