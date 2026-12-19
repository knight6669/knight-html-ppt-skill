#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { pack, readNetwork } = require('../assets/exporter');

async function main() {
  const [input, format = 'single', output] = process.argv.slice(2);
  if (!input || !['single', 'split'].includes(format)) {
    console.error('Usage: node scripts/export-deck.js path/to/index.html [single|split] [output]');
    process.exitCode = 1;
    return;
  }
  const source = path.resolve(input);
  const target = path.resolve(output || source.replace(/\.html?$/i, '') + (format === 'single' ? '-single.html' : '-split.zip'));
  if (source === target) throw new Error('Choose an output path different from the source HTML.');
  const read = url => url.protocol === 'file:' ? fs.readFile(url) : readNetwork(url);
  const payload = await pack(await fs.readFile(source, 'utf8'), pathToFileURL(source), read, format);
  await fs.writeFile(target, payload);
  console.log(target);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
