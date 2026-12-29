import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBlockedList, validateOfficialCatalog } from './schema.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const officialPath = path.join(ROOT, 'official.json');
const blockedPath = path.join(ROOT, 'blocked.json');

let failed = false;

function readJson(file, label) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return { text, json: JSON.parse(text) };
  } catch (error) {
    console.error(`${label}: unable to read JSON: ${error?.message ?? String(error)}`);
    failed = true;
    return null;
  }
}

const officialFile = readJson(officialPath, 'official.json');
if (officialFile) {
  const result = validateOfficialCatalog(officialFile.json);
  if (!result.ok) {
    failed = true;
    for (const error of result.errors) console.error(`official.json: ${error}`);
  } else {
    console.log(`official.json: OK (${officialFile.json.items.length} items)`);
  }
  if (/data:image\//i.test(officialFile.text)) {
    failed = true;
    console.error('official.json: data:image/ URI is not allowed');
  } else {
    console.log('official.json: OK (no data:image/ URIs)');
  }
}

const blockedFile = readJson(blockedPath, 'blocked.json');
if (blockedFile) {
  const result = validateBlockedList(blockedFile.json);
  if (!result.ok) {
    failed = true;
    for (const error of result.errors) console.error(`blocked.json: ${error}`);
  } else {
    console.log(`blocked.json: OK (${blockedFile.json.rules.length} rules)`);
  }
}

if (failed) {
  console.error('CHECK FAILED');
  process.exitCode = 1;
} else {
  console.log('CHECK PASSED');
}
