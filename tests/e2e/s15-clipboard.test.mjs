// S15 end-to-end suite: rich paste (HTML to Markdown), pasted images and copy as rich text, against the real release
// exe. The clipboard is the user's: the suite saves its text or image first and puts it back at the end.
//
// These tests use the real keyboard and mouse (through the debugging port): leave the machine alone while they run.

import assert from "node:assert/strict";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { clipboard, fixture, getRunDir, launchApp, runClipboardPs, setClipboard, sleep } from "./lib/app.mjs";

const apps = [];
const start = async (opts = {}) => {
  for (const old of apps) await old.close();
  const a = await launchApp(opts);
  apps.push(a);
  await a.waitFor(`document.visibilityState === 'visible'`);
  await a.waitFor(`!!(window.__mdtiger && window.__mdtiger.workspace)`);
  await a.focusWindow();
  return a;
};

const E = (app, js) => app.eval(js);
const ws = `window.__mdtiger.workspace`;
const text = (app) => E(app, `${ws}.active.text`);
const setMode = (app, mode) => E(app, `${ws}.setMode(${ws}.active, ${JSON.stringify(mode)})`);
const run = (app, id) => E(app, `window.__mdtiger.commands.get(${JSON.stringify(id)}).run()`);
const press = (app, selector) => E(app, `document.querySelector(${JSON.stringify(selector)}).click()`);
/** Replaces the document's text and puts the cursor at `cursor` (default: the end). */
const setDoc = (app, value, cursor = value.length) =>
  E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify(value)} }, selection: { anchor: ${cursor} } }); v.focus(); })()`);
const rightClick = async (app, x, y) => {
  await app.focusWindow();
  await app.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await app.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 });
  await app.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 });
};
/** Opens the context menu at the editor's cursor. */
const menuAtCursor = async (app) => {
  const at = await E(app, `(() => { const v = ${ws}.active.view; const c = v.coordsAtPos(v.state.selection.main.head); return { x: c.left + 1, y: (c.top + c.bottom) / 2 }; })()`);
  await rightClick(app, at.x, at.y);
  await app.waitFor(`!!document.getElementById('context-menu')`);
};

// ---------------------------------------------------------------- clipboard helpers (Windows PowerShell)

/** UTF-8 CF_HTML with correct byte offsets around `fragment`. */
function cfHtml(fragment) {
  const pre = "<html><body><!--StartFragment-->";
  const post = "<!--EndFragment--></body></html>";
  const head = (sh, eh, sf, ef) =>
    `Version:0.9\r\nStartHTML:${String(sh).padStart(10, "0")}\r\nEndHTML:${String(eh).padStart(10, "0")}\r\nStartFragment:${String(sf).padStart(10, "0")}\r\nEndFragment:${String(ef).padStart(10, "0")}\r\n`;
  const len = (s) => Buffer.byteLength(s, "utf8");
  const sh = len(head(0, 0, 0, 0));
  const sf = sh + len(pre);
  const ef = sf + len(fragment);
  const eh = ef + len(post);
  return head(sh, eh, sf, ef) + pre + fragment + post;
}

/** Puts HTML (as "HTML Format", raw UTF-8 bytes) and its plain text on the clipboard, as Word and browsers do. */
function setClipboardHtml(html, plain) {
  runClipboardPs(
    `Invoke-ClipRetry {
      $d = New-Object Windows.Forms.DataObject
      $d.SetData('HTML Format', (New-Object IO.MemoryStream(,[Text.Encoding]::UTF8.GetBytes($env:MDT_HTML))))
      $d.SetData([Windows.Forms.DataFormats]::UnicodeText, $env:MDT_TEXT)
      [Windows.Forms.Clipboard]::SetDataObject($d, $true)
    }`,
    { MDT_HTML: cfHtml(html), MDT_TEXT: plain },
  );
}

/** Puts a small red bitmap (CF_BITMAP / CF_DIB, as a screenshot tool does) and nothing else on the clipboard. */
function setClipboardImage() {
  runClipboardPs(`Add-Type -AssemblyName System.Drawing
    Invoke-ClipRetry {
      $b = New-Object Drawing.Bitmap 6, 4
      $g = [Drawing.Graphics]::FromImage($b); $g.Clear([Drawing.Color]::Red); $g.Dispose()
      [Windows.Forms.Clipboard]::SetImage($b)
    }`);
}

/** The "HTML Format" on the clipboard ("" if none). */
function clipboardHtmlFormat() {
  return runClipboardPs(`Invoke-ClipRetry { $h = [Windows.Forms.Clipboard]::GetText([Windows.Forms.TextDataFormat]::Html); if ($h) { $h } else { '' } }`);
}

/** Saves what the user had on the clipboard (text or an image) so `restoreClipboard` can put it back. */
function saveClipboard() {
  const png = join(getRunDir(), "saved-clipboard.png");
  const kind = runClipboardPs(
    `Add-Type -AssemblyName System.Drawing
    Invoke-ClipRetry { if ([Windows.Forms.Clipboard]::ContainsImage()) { [Windows.Forms.Clipboard]::GetImage().Save($env:MDT_PNG, [Drawing.Imaging.ImageFormat]::Png); 'image' } elseif ([Windows.Forms.Clipboard]::ContainsText()) { 'text' } else { 'none' } }`,
    { MDT_PNG: png },
  ).trim();
  return { kind, png, text: kind === "text" ? clipboard().text : "" };
}

function restoreClipboard(saved) {
  if (!saved) return;
  if (saved.kind === "text") setClipboard(saved.text);
  else if (saved.kind === "image")
    runClipboardPs(`Add-Type -AssemblyName System.Drawing
      Invoke-ClipRetry { $i = [Drawing.Image]::FromFile($env:MDT_PNG); [Windows.Forms.Clipboard]::SetImage($i); $i.Dispose() }`, { MDT_PNG: saved.png });
  else runClipboardPs(`Invoke-ClipRetry { [Windows.Forms.Clipboard]::Clear() }`);
}

const WORDISH = '<h2>Pasted title</h2><p class=MsoNormal>Some <b>bold</b> and <a href="https://example.com/x">a link</a></p><ul><li>one</li><li>two</li></ul>';
const WORDISH_TEXT = "Pasted title\r\nSome bold and a link\r\none\r\ntwo";
const WORDISH_MD = "## Pasted title\n\nSome **bold** and [a link](https://example.com/x)\n\n- one\n- two";

describe("S15 clipboard", () => {
  let saved = null;
  before(() => {
    saved = saveClipboard();
  });
  after(async () => {
    for (const a of apps) await a.close();
    restoreClipboard(saved);
  });

  it("1. Ctrl+V of HTML in Source pastes Markdown, as one undo step", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setMode(app, "source");
    await setDoc(app, "Intro\n");
    setClipboardHtml(WORDISH, WORDISH_TEXT);
    await app.key("Ctrl+V", { commands: ["paste"] });
    await app.waitFor(`${ws}.active.text.includes('## Pasted title')`, 4000);
    assert.equal(await text(app), `Intro\n\n${WORDISH_MD}\n`);
    await app.key("Ctrl+Z");
    await app.waitFor(`${ws}.active.text === 'Intro\\n'`);
  });

  it("2. the context menu's Paste in Split does the same through the shell", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setMode(app, "split");
    await setDoc(app, "Intro\n");
    setClipboardHtml(WORDISH, WORDISH_TEXT);
    await menuAtCursor(app);
    await press(app, "#ctx-paste");
    await app.waitFor(`${ws}.active.text.includes('## Pasted title')`, 4000);
    assert.equal(await text(app), `Intro\n\n${WORDISH_MD}\n`);
  });

  it("3. inside a code block, and with Paste as plain text, the plain text goes in", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setMode(app, "source");
    const doc = "```\ncode \n```\n";
    await setDoc(app, doc, "```\ncode ".length);
    setClipboardHtml("<p>x <b>bold</b></p>", "x bold");
    await app.key("Ctrl+V", { commands: ["paste"] });
    await app.waitFor(`${ws}.active.text.includes('x bold')`, 4000);
    assert.equal(await text(app), "```\ncode x bold\n```\n");
    await setDoc(app, "A ");
    await app.key("Ctrl+Shift+V");
    await app.waitFor(`${ws}.active.text.includes('x bold')`, 4000);
    assert.equal(await text(app), "A x bold");
  });

  it("4. a pasted image is saved in images/ next to the document and linked; Rendered shows it", async () => {
    const doc = fixture("plain.md");
    const dir = join(dirname(doc), "images");
    rmSync(dir, { recursive: true, force: true });
    const app = await start({ files: [doc] });
    await setMode(app, "source");
    await setDoc(app, "Shot: ");
    setClipboardImage();
    await app.key("Ctrl+V", { commands: ["paste"] });
    await app.waitFor(`/!\\[\\]\\(images\\/pasted-\\d{8}-\\d{6}\\.png\\)/.test(${ws}.active.text)`, 6000);
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^pasted-\d{8}-\d{6}\.png$/);
    assert.equal(await text(app), `Shot: ![](images/${files[0]})`);
    // The context menu's Paste reads the bitmap natively (Windows): a second file.
    await menuAtCursor(app);
    await press(app, "#ctx-paste");
    await app.waitFor(`(${ws}.active.text.match(/images\\/pasted-/g) || []).length === 2`, 6000);
    assert.equal(readdirSync(dir).length, 2);
    await run(app, "file.save");
    await setMode(app, "rendered");
    await app.waitFor(`[...document.querySelectorAll('.rendered-pane img')].filter((i) => i.complete && i.naturalWidth === 6).length === 2`, 6000);
  });

  it("5. an untitled document refuses a pasted image with a hint", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await run(app, "file.new");
    await app.waitFor(`${ws}.active.path === null`);
    await setMode(app, "source");
    await E(app, `${ws}.active.view.focus()`);
    setClipboardImage();
    await app.key("Ctrl+V", { commands: ["paste"] });
    await app.waitFor(`document.getElementById('status').textContent.includes('Save the document first')`, 4000);
    assert.equal(await text(app), "");
  });

  it("6. Copy in Rendered gives clean HTML; the code part is plain monospace", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setMode(app, "source");
    await setDoc(app, "# Head\n\nSome **bold** text.\n\n```js\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
    await setMode(app, "rendered");
    await app.waitFor(`!!document.querySelector('.rendered-pane .code-block .tok-keyword')`, 6000);
    await E(app, `(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.rendered-pane .rendered-doc')); getSelection().removeAllRanges(); getSelection().addRange(r); document.querySelector('.rendered-pane').focus(); })()`);
    await app.key("Ctrl+C", { commands: ["copy"] });
    await sleep(300);
    const c = clipboard();
    assert.ok(c.formats.includes("HTML Format"), `formats: ${c.formats}`);
    assert.match(c.text, /Head/);
    const html = clipboardHtmlFormat();
    assert.match(html, /<h1>Head<\/h1>/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /<pre style="font-family: Consolas[^"]*">const a = 1;<\/pre>/);
    assert.match(html, /<table border="1"/);
    assert.doesNotMatch(html, /tok-|class=|data-from|background/);
  });

  it("7. Copy as rich text in Source puts HTML and the Markdown on the clipboard; a code-only Rendered copy stays plain", async () => {
    const app = await start({ files: [fixture("plain.md")] });
    await setMode(app, "source");
    const md = "Some **bold** and `code`.";
    await setDoc(app, md);
    await E(app, `(() => { const v = ${ws}.active.view; v.dispatch({ selection: { anchor: 0, head: v.state.doc.length } }); v.focus(); })()`);
    await menuAtCursor(app);
    await press(app, "#ctx-copy-rich");
    await app.waitFor(`document.getElementById('status').textContent.includes('Copied as rich text')`, 4000);
    const c = clipboard();
    assert.equal(c.text, md);
    assert.ok(c.formats.includes("HTML Format"));
    assert.match(clipboardHtmlFormat(), /<strong>bold<\/strong> and <code style="font-family: Consolas[^"]*">code<\/code>/);
    // FR-CODE-08 still holds: a selection inside one code block is plain text only.
    await setDoc(app, "```\nplain code\n```\n");
    await setMode(app, "rendered");
    await app.waitFor(`!!document.querySelector('.rendered-pane .code-block pre')`, 6000);
    await E(app, `(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.rendered-pane .code-block pre')); getSelection().removeAllRanges(); getSelection().addRange(r); document.querySelector('.rendered-pane').focus(); })()`);
    await app.key("Ctrl+C", { commands: ["copy"] });
    await sleep(300);
    const p = clipboard();
    assert.equal(p.text, "plain code");
    assert.ok(!p.formats.includes("HTML Format"), `formats: ${p.formats}`);
  });
});
