/* Shared browser and CLI packager for classic-script Knight HTML decks. */
(function () {
  'use strict';

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const types = {
    css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon',
    woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf',
    mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg'
  };

  function assetURL(value, base) {
    if (!value || /^(?:#|data:|mailto:|tel:)/i.test(value)) return null;
    const url = new URL(value.replace(/&amp;/g, '&'), base);
    if (!['file:', 'https:', 'http:'].includes(url.protocol)) throw new Error('不支持的资源地址 ' + value);
    url.hash = '';
    return url;
  }

  function dataURL(bytes, mime) {
    return 'data:' + mime + ';base64,' + encodeBase64(bytes);
  }

  function encodeBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    return btoa(chunks.join(''));
  }

  function relativeAssetPath(page, asset) {
    const base = new URL('.', page).pathname.split('/').slice(0, -1);
    const parts = asset.pathname.split('/');
    let common = 0;
    while (common < base.length && base[common] === parts[common]) common++;
    return '../'.repeat(base.length - common) + parts.slice(common).join('/');
  }

  function resourceScript(page, records) {
    const assets = Object.create(null);
    for (const { url, bytes } of records.values()) {
      if (url.origin === page.origin) assets[relativeAssetPath(page, url)] = encodeBase64(bytes);
    }
    return encoder.encode('/* Generated from the deck assets. */\nwindow.KnightExportResources = ' +
      JSON.stringify(assets) + ';\n');
  }

  async function replaceAsync(text, pattern, replace) {
    const pieces = [];
    let end = 0;
    for (const match of text.matchAll(pattern)) {
      pieces.push(text.slice(end, match.index), await replace(match));
      end = match.index + match[0].length;
    }
    pieces.push(text.slice(end));
    return pieces.join('');
  }

  const tokens = /<!--[\s\S]*?-->|<(script|style)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/\1\s*>|<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;

  function attr(tag, key) {
    const match = new RegExp('(?:^|\\s)' + key + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag);
    return match && (match[1] ?? match[2] ?? match[3]);
  }

  function setAttr(tag, key, value) {
    const escaped = value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const pattern = new RegExp('(\\s)' + key + '\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s>]+)', 'i');
    return pattern.test(tag) ? tag.replace(pattern, (_, space) => space + key + '="' + escaped + '"') :
      tag.replace(/\/?>$/, ending => ' ' + key + '="' + escaped + '"' + ending);
  }

  function inspect(html) {
    const tags = Array.from(html.matchAll(tokens));
    const rootTag = tags.find(m => /^<html\b/i.test(m[0]));
    if (!rootTag) throw new Error('找不到 HTML 根标签');
    const root = rootTag[0];
    const script = tags.find(m => m[1]?.toLowerCase() === 'script' && /(?:^|\/)runtime\.js(?:[?#]|$)/.test(attr(m[2], 'src') || ''));
    if (!script) throw new Error('找不到分文件版的 Knight runtime.js');
    const theme = tags.find(m => /^<link\b/i.test(m[0]) && attr(m[0], 'id') === 'theme-link')?.[0];
    const themeNames = (attr(root, 'data-themes') || '').split(',').map(s => s.trim()).filter(s => /^[\w-]+$/.test(s));
    const fx = tags.find(m => m[1]?.toLowerCase() === 'script' && /(?:^|\/)fx-runtime\.js(?:[?#]|$)/.test(attr(m[2], 'src') || ''));
    return { root, rootOffset: rootTag.index, script, theme, themeNames, fx };
  }

  async function pack(html, entry, read, mode = 'single') {
    const page = new URL(entry);
    const entryName = decodeURIComponent(page.pathname.split('/').pop());
    const resourceName = entryName + '.export-assets.js';
    const resourceHref = encodeURIComponent(resourceName);
    const { script, root, rootOffset, theme, themeNames, fx } = inspect(html);
    const runtime = new URL(attr(script[2], 'src'), page);
    const runtimeBase = new URL('.', runtime);
    const records = new Map();
    const single = mode === 'single';

    async function load(url) {
      if (!records.has(url.href)) {
        const bytes = await read(url);
        const ext = url.pathname.split('.').pop().toLowerCase();
        records.set(url.href, { url, bytes, mime: types[ext] || 'application/octet-stream' });
      }
      return records.get(url.href);
    }

    async function embed(value, base, kind) {
      const url = assetURL(value, base);
      if (!url) return value;
      if (!single && url.origin !== page.origin) return value;
      const item = await load(url);
      if (kind === 'css') {
        if (item.processing) throw new Error('CSS 循环引用 ' + url.pathname);
        if (item.css === undefined) {
          item.processing = true;
          item.css = await rewriteCSS(decoder.decode(item.bytes), url);
          item.processing = false;
        }
        if (single) return dataURL(encoder.encode(item.css), 'text/css;charset=utf-8');
      }
      if (!single) return value;
      const fragment = /#[^#]*$/.exec(value)?.[0] || '';
      return dataURL(item.bytes, kind === 'js' ? 'text/javascript;charset=utf-8' : item.mime) + fragment;
    }

    async function rewriteCSS(css, base) {
      const imports = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)|"([^"]*)"|'([^']*)')([^;]*);/gi;
      css = await replaceAsync(css, imports, async m => {
        const url = m.slice(1, 6).find(v => v !== undefined);
        if (/^https?:\/\/fonts\.googleapis\.com\//i.test(url)) return single ? '' : m[0];
        return '@import url("' + await embed(url, base, 'css') + '")' + m[6] + ';';
      });
      return replaceAsync(css, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi, async m =>
        'url("' + await embed(m[1] ?? m[2] ?? m[3], base) + '")');
    }

    const editorCSS = await embed(new URL('editor.css', runtimeBase).href, page, 'css');
    const editorJS = await embed(new URL('editor.js', runtimeBase).href, page, 'js');
    if (!single) await load(new URL('exporter.js', runtimeBase));
    const themeBase = attr(root, 'data-theme-base') || (theme ? new URL('.', new URL(attr(theme, 'href'), page)).href : new URL('themes/', runtimeBase).href);
    const themeURLs = {};
    for (const name of themeNames) {
      themeURLs[name] = await embed(new URL(name + '.css', new URL(themeBase, page)).href, page, 'css');
    }

    const fxTags = [];
    if (fx) {
      const fxURL = new URL(attr(fx[2], 'src'), page);
      const fxFile = decoder.decode((await load(fxURL)).bytes);
      const list = /const FX_LIST\s*=\s*\[([\s\S]*?)\]/.exec(fxFile)?.[1] || '';
      const names = Array.from(list.matchAll(/'([\w-]+)'/g), m => m[1]);
      for (const name of names) {
        const href = await embed(new URL('fx/' + name + '.js', fxURL).href, page, 'js');
        if (single) fxTags.push('<script src="' + href + '"></script>');
      }
    }

    const output = await replaceAsync(html, tokens, async m => {
      const token = m[0];
      if (token.startsWith('<!--')) return token;
      if (m[1]?.toLowerCase() === 'style') {
        return '<style' + m[2] + '>' + await rewriteCSS(m[3], page) + '</style>';
      }
      if (m[1]?.toLowerCase() === 'script') {
        const src = attr(m[2], 'src');
        if (!src) return token;
        const open = setAttr('<script' + m[2] + '>', 'src', await embed(src, page, 'js'));
        return (single && fx && token === fx[0] ? fxTags.join('\n') + '\n' : '') + open + m[3] + '</script>';
      }
      if (/^<html\b/i.test(token)) {
        if (single) {
          const clean = token.replace(/\sdata-knight-export-assets\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '');
          return setAttr(clean, 'data-knight-standalone', 'true');
        }
        return setAttr(token, 'data-knight-export-assets', resourceHref);
      }
      if (single && /^<\/head\s*>/i.test(token)) {
        return '<link rel="stylesheet" href="' + editorCSS + '">\n' +
          '<script type="application/json" id="knight-embedded-theme-urls">' + JSON.stringify(themeURLs) + '</script>\n' + token;
      }
      if (single && /^<\/body\s*>/i.test(token)) return '<script src="' + editorJS + '"></script>\n' + token;
      if (token.startsWith('</')) return token;

      let tag = token;
      const style = attr(tag, 'style');
      if (style) tag = setAttr(tag, 'style', await rewriteCSS(style, page));
      const isLink = /^<link\b/i.test(tag);
      if (isLink && attr(tag, 'href') && /(?:^|\s)(?:stylesheet|icon)(?:\s|$)/i.test(attr(tag, 'rel') || '')) {
        tag = setAttr(tag, 'href', await embed(attr(tag, 'href'), page,
          attr(tag, 'rel').includes('stylesheet') ? 'css' : undefined));
      }
      const media = /^(?:<(?:img|source|video|audio|track|image|embed)\b)/i.test(tag);
      if (media) {
        for (const key of ['src', 'poster', 'href', 'xlink:href']) {
          const value = attr(tag, key);
          if (value) tag = setAttr(tag, key, await embed(value, page));
        }
        const srcset = attr(tag, 'srcset');
        if (srcset && !srcset.includes('data:')) {
          const entries = await Promise.all(srcset.split(',').map(async item => {
            const [url, ...descriptor] = item.trim().split(/\s+/);
            return [await embed(url, page), ...descriptor].join(' ');
          }));
          tag = setAttr(tag, 'srcset', entries.join(', '));
        }
      }
      return tag;
    });

    if (single) return encoder.encode(output);
    const resources = resourceScript(page, records);
    if (mode === 'prepare') {
      const prepared = html.slice(0, rootOffset) + setAttr(root, 'data-knight-export-assets', resourceHref) +
        html.slice(rootOffset + root.length);
      return { html: prepared, resourceName, resources };
    }

    const paths = [
      { url: page, bytes: encoder.encode(output) },
      { url: new URL(resourceHref, page), bytes: resources },
      ...records.values()
    ]
      .filter(item => item.url.origin === page.origin);
    const pathParts = paths.map(item => decodeURIComponent(item.url.pathname).split('/').slice(1));
    let prefix = 0;
    while (pathParts.every(parts => parts.length > prefix + 1 && parts[prefix] === pathParts[0][prefix])) prefix++;
    const entries = new Map();
    paths.forEach((item, i) => {
      const name = pathParts[i].slice(prefix).join('/');
      if (!entries.has(name)) entries.set(name, item.bytes);
    });
    return zip(entries);
  }

  function zip(entries) {
    const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
      for (let bit = 0; bit < 8; bit++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
      return i;
    });
    const chunks = [];
    const central = [];
    let offset = 0;
    let centralSize = 0;
    for (const [name, bytes] of entries) {
      const label = encoder.encode(name);
      let crc = 0xffffffff;
      for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
      crc = (crc ^ 0xffffffff) >>> 0;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(12, 0x0021, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, label.length, true);
      const index = new DataView(new ArrayBuffer(46));
      index.setUint32(0, 0x02014b50, true);
      index.setUint16(4, 20, true);
      new Uint8Array(index.buffer).set(new Uint8Array(local.buffer, 4, 26), 6);
      index.setUint32(42, offset, true);
      chunks.push(new Uint8Array(local.buffer), label, bytes);
      central.push(new Uint8Array(index.buffer), label);
      offset += 30 + label.length + bytes.length;
      centralSize += 46 + label.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.size, true);
    end.setUint16(10, entries.size, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    const archive = new Uint8Array(offset + centralSize + 22);
    let cursor = 0;
    for (const bytes of [...chunks, ...central, new Uint8Array(end.buffer)]) {
      archive.set(bytes, cursor);
      cursor += bytes.length;
    }
    return archive;
  }

  async function readNetwork(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('无法读取 ' + url.pathname + '（' + response.status + '）');
    return new Uint8Array(await response.arrayBuffer());
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { pack, readNetwork };
    return;
  }

  function installMenu() {
    const ui = document.createElement('div');
    ui.className = 'knight-export';
    ui.setAttribute('data-knight-export-ui', '');
    ui.setAttribute('data-wheel-ignore', 'true');
    ui.innerHTML = '<style>' +
      '.knight-export{position:fixed;z-index:10020;top:0;right:0;padding:10px 12px 12px;color:#172238;font:13px/1.4 system-ui,sans-serif}' +
      '.knight-export button{font:inherit;color:inherit;cursor:pointer}' +
      '.knight-export .knight-export-trigger{opacity:0;display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid color-mix(in srgb,var(--text-1,#172238) 13%,transparent);background:color-mix(in srgb,var(--surface,#fff) 74%,transparent);color:var(--text-1,#172238);border-radius:8px;transition:opacity .16s,background .16s}' +
      '.knight-export:hover .knight-export-trigger{opacity:.72}' +
      '.knight-export .knight-export-trigger:hover,.knight-export .knight-export-trigger:focus-visible,.knight-export[data-open] .knight-export-trigger{opacity:1;background:var(--surface,#fff);box-shadow:0 2px 8px #14254212}' +
      '.knight-export-trigger:focus-visible{outline:2px solid var(--accent,#2563eb);outline-offset:3px}' +
      '.knight-export-icon{position:relative;display:block;width:12px;height:13px;background:linear-gradient(currentColor,currentColor) center 1px/1px 7px no-repeat}' +
      '.knight-export-icon::before{content:"";position:absolute;left:4px;top:4px;width:4px;height:4px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg)}' +
      '.knight-export-icon::after{content:"";position:absolute;inset:8px 0 0;border:1px solid currentColor;border-top:0;border-radius:0 0 2px 2px}' +
      '@media(hover:none){.knight-export .knight-export-trigger{width:36px;height:36px;opacity:.72}.knight-export .knight-export-panel{top:51px}}' +
      '@media(prefers-reduced-motion:reduce){.knight-export .knight-export-trigger{transition:none}}' +
      '.knight-export-panel{position:absolute;top:43px;right:12px;width:236px;padding:7px;border:1px solid #c9d3e4;border-radius:13px;background:#fff;box-shadow:0 18px 48px #14254230}' +
      '.knight-export-panel button{display:block;width:100%;border:0;background:#fff;border-radius:7px;text-align:left;padding:9px 10px}' +
      '.knight-export-panel button:hover,.knight-export-panel button:focus-visible{background:#edf3fc}' +
      '.knight-export-panel button:disabled{opacity:.55;cursor:wait}' +
      '.knight-export-panel small,.knight-export-status{display:block;margin-top:3px;color:#4d607c}' +
      '.knight-export-status{margin:5px 10px;overflow-wrap:anywhere}.knight-export-status:empty{display:none}' +
      '@media print{.knight-export{display:none}}' +
      '</style><button class="knight-export-trigger" type="button" aria-label="导出" title="导出" aria-expanded="false" aria-controls="knight-export-panel">' +
      '<span class="knight-export-icon" aria-hidden="true"></span></button>' +
      '<div id="knight-export-panel" class="knight-export-panel" hidden>' +
      '<button type="button" data-format="single"><b>单文件 HTML</b><small>一个文件，离线演示和编辑</small></button>' +
      '<button type="button" data-format="split"><b>分文件 ZIP</b><small>保留 HTML 与资源目录</small></button>' +
      '<div class="knight-export-status" role="status"></div></div>';
    document.body.appendChild(ui);
    const trigger = ui.querySelector('.knight-export-trigger');
    const panel = ui.querySelector('.knight-export-panel');
    const status = ui.querySelector('[role=status]');
    const buttons = [...panel.querySelectorAll('button')];
    let localSource;
    let preparedAssets;
    let busy = false;

    function setOpen(open) {
      panel.hidden = !open;
      trigger.setAttribute('aria-expanded', String(open));
      ui.toggleAttribute('data-open', open);
    }
    trigger.addEventListener('click', () => setOpen(panel.hidden));
    document.addEventListener('pointerdown', event => {
      if (!busy && !ui.contains(event.target)) setOpen(false);
    });
    ui.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !busy) {
        setOpen(false);
        trigger.focus();
      }
      event.stopPropagation();
    });

    async function getLocalFile(directory, parts) {
      for (const name of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(name);
      return directory.getFileHandle(parts[parts.length - 1]);
    }

    async function chooseLocalSource() {
      if (typeof window.showDirectoryPicker !== 'function') {
        throw new Error('此浏览器无法读取本地资源。请用 Edge、Chrome 或命令行导出。');
      }
      const directory = await window.showDirectoryPicker({ id: 'knight-deck-resources', mode: 'read' });
      const parts = decodeURIComponent(location.pathname).split('/');
      for (let i = parts.length - 2; i > 0; i--) {
        if (parts[i] !== directory.name) continue;
        try {
          await getLocalFile(directory, parts.slice(i + 1));
          return { directory, prefix: parts.slice(0, i + 1).join('/') + '/' };
        } catch (error) {
          if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') throw error;
        }
      }
      throw new Error('请选择包含当前 HTML 和资源的文件夹。');
    }

    async function read(url) {
      if (url.protocol !== 'file:') return readNetwork(url);
      if (preparedAssets) {
        const key = relativeAssetPath(new URL(location.href), url);
        if (!Object.hasOwn(preparedAssets, key)) {
          throw new Error('导出资源缺少 ' + decodeURIComponent(url.pathname.split('/').pop()) + '。请重新准备导出资源。');
        }
        const payload = preparedAssets[key];
        return Uint8Array.from(atob(payload), char => char.charCodeAt(0));
      }
      const path = decodeURIComponent(url.pathname);
      const { directory, prefix } = localSource;
      const missing = () => new Error('无法读取 ' + path.split('/').pop() + '。请选择包含全部资源的文件夹。');
      if (!path.startsWith(prefix)) throw missing();
      try {
        const handle = await getLocalFile(directory, path.slice(prefix.length).split('/'));
        return new Uint8Array(await (await handle.getFile()).arrayBuffer());
      } catch (error) {
        if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') throw missing();
        throw error;
      }
    }

    function loadPreparedAssets(src) {
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.setAttribute('data-knight-export-ui', '');
        script.onload = () => {
          const assets = window.KnightExportResources;
          delete window.KnightExportResources;
          script.remove();
          if (assets && typeof assets === 'object') resolve(assets);
          else reject(new Error('导出资源无效。请重新准备导出资源。'));
        };
        script.onerror = () => {
          script.remove();
          reject(new Error('缺少导出资源文件。请完整解压分文件 ZIP，或重新准备导出资源。'));
        };
        document.head.appendChild(script);
      });
    }

    for (const button of buttons) button.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      buttons.forEach(item => { item.disabled = true; });
      try {
        if (location.protocol === 'file:' && !preparedAssets && !localSource) {
          const resource = document.documentElement.getAttribute('data-knight-export-assets');
          if (resource) {
            status.textContent = '正在读取预备资源…';
            preparedAssets = await loadPreparedAssets(resource);
          } else {
            status.textContent = '旧版演示需要选择资源文件夹。导出只读取文件，并在本地打包。';
            localSource = await chooseLocalSource();
          }
        }
        status.textContent = '正在打包…';
        const clone = document.documentElement.cloneNode(true);
        clone.querySelectorAll('[data-knight-export-ui]').forEach(node => node.remove());
        const html = window.KnightDeckEditor?.serialize() || '<!DOCTYPE html>\n' + clone.outerHTML;
        const format = button.dataset.format;
        const page = new URL(location.href);
        page.hash = '';
        page.search = '';
        const payload = await pack(html, page, read, format);
        const name = decodeURIComponent(page.pathname.split('/').pop()).replace(/\.html?$/i, '');
        const url = URL.createObjectURL(new Blob([payload], {
          type: format === 'single' ? 'text/html;charset=utf-8' : 'application/zip'
        }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = name + (format === 'single' ? '-single.html' : '-split.zip');
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        status.textContent = '已生成下载';
      } catch (error) {
        localSource = null;
        if (error.name === 'AbortError') status.textContent = '已取消导出';
        else if (error.name === 'SecurityError' || error.name === 'NotAllowedError') {
          status.textContent = '浏览器未授权读取资源。请重新选择文件夹，或使用命令行导出。';
        } else status.textContent = error.message || '导出失败';
      } finally {
        busy = false;
        buttons.forEach(item => { item.disabled = false; });
      }
    });
  }

  installMenu();
})();
