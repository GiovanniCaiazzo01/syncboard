import { Editor } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { schemaExtensions } from '../src/editor/schema.ts';

/**
 * Yjs merges characters, not intentions. These tests pin down what that means
 * for structural edits, including the results nobody would call right. They are
 * the evidence for docs/limits.md: when one changes, so must that page.
 */

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

function open(doc: Y.Doc, extensions = schemaExtensions()): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...extensions, Collaboration.configure({ document: doc, field: 'content' })],
  });
  editors.push(editor);
  return editor;
}

async function exchange(...docs: Y.Doc[]): Promise<void> {
  const updates = docs.map((doc) => Y.encodeStateAsUpdate(doc));
  for (const doc of docs) for (const update of updates) Y.applyUpdate(doc, update, 'remote');
  await settle();
}

/** Both edit the same starting content without seeing each other, then merge. */
async function merge(
  html: string,
  alice: (editor: Editor) => void,
  bob: (editor: Editor) => void,
): Promise<string> {
  let result: string | null = null;
  // Client ids break ties, so every case runs with both orders.
  for (const [aliceId, bobId] of [
    [1, 2],
    [2, 1],
  ] as const) {
    const [a, b] = [new Y.Doc(), new Y.Doc()];
    a.clientID = aliceId;
    b.clientID = bobId;
    const aliceEditor = open(a);
    aliceEditor.commands.setContent(html);
    await settle();
    await exchange(a, b);
    const bobEditor = open(b);
    await settle();
    alice(aliceEditor);
    bob(bobEditor);
    await settle();
    await exchange(a, b);
    // A second exchange carries whatever the editors changed while merging.
    await exchange(a, b);
    expect(bobEditor.getHTML()).toBe(aliceEditor.getHTML());
    if (result !== null) expect(aliceEditor.getHTML()).toBe(result);
    result = aliceEditor.getHTML();
  }
  return result!;
}

const TEXT = '<p>Hello brave world</p>';
const splitAfterHello = (editor: Editor) =>
  void editor.chain().setTextSelection(7).splitBlock().run();
const type = (at: number, text: string) => (editor: Editor) =>
  void editor.commands.insertContentAt(at, text);

describe('merges as intended', () => {
  it('typing in two places of a paragraph', async () => {
    expect(await merge(TEXT, type(1, 'Oh. '), type(18, '!'))).toBe('<p>Oh. Hello brave world!</p>');
  });

  it('typing inside text that is being made bold', async () => {
    const bold = (editor: Editor) =>
      void editor.chain().setTextSelection({ from: 7, to: 12 }).toggleBold().run();
    expect(await merge(TEXT, bold, type(9, 'NEW'))).toBe(
      '<p>Hello <strong>brNEWave</strong> world</p>',
    );
  });

  it('typing before the point where the paragraph is split', async () => {
    expect(await merge(TEXT, splitAfterHello, type(3, 'NEW'))).toBe(
      '<p>HeNEWllo </p><p>brave world</p>',
    );
  });
});

describe('known limits: converges, but not to what people meant', () => {
  it('text typed after a split point stays in the first half', async () => {
    expect(await merge(TEXT, splitAfterHello, type(13, 'NEW '))).toBe(
      '<p>Hello NEW </p><p>brave world</p>',
    );
  });

  it('two identical splits duplicate the second half', async () => {
    expect(await merge(TEXT, splitAfterHello, splitAfterHello)).toBe(
      '<p>Hello </p><p>brave world</p><p>brave world</p>',
    );
  });

  it('text typed while the paragraph becomes a heading ends up below it', async () => {
    const heading = (editor: Editor) =>
      void editor.chain().setTextSelection(3).setHeading({ level: 1 }).run();
    expect(await merge(TEXT, heading, type(7, 'NEW '))).toBe(
      '<h1>Hello brave world</h1><p>NEW </p>',
    );
  });

  it('text typed in a paragraph that is being deleted is lost', async () => {
    const remove = (editor: Editor) => void editor.commands.deleteRange({ from: 0, to: 19 });
    expect(await merge(`${TEXT}<p>second</p>`, remove, type(7, 'NEW '))).toBe('<p>second</p>');
  });
});

describe('why SCHEMA_VERSION exists', () => {
  it('a client with an older schema deletes what it does not know, for everybody', async () => {
    const [current, old] = [new Y.Doc(), new Y.Doc()];
    const currentEditor = open(current);
    currentEditor.commands.setContent(
      '<p>keep</p><ul data-type="taskList"><li data-type="taskItem"><p>important</p></li></ul>',
    );
    await settle();
    await exchange(current, old);
    const oldEditor = open(old, [StarterKit.configure({ undoRedo: false })]);
    await settle();
    oldEditor.commands.insertContentAt(1, 'x');
    await settle();
    await exchange(current, old);
    expect(currentEditor.getHTML()).not.toContain('important');
  });
});
