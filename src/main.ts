import { App, MarkdownPostProcessorContext, MarkdownRenderChild, MarkdownView, Menu, Modal, Notice, Plugin, Scope, TFile } from "obsidian";
import { blockAt, insertion, replaceBlock } from "./block";
import { Host, TimingEditor } from "./editor";
import { draw, wavedromImage } from "./picture";
import { TEMPLATE, TEMPLATES } from "./templates";
import { attachToolbar, copyPng } from "./view";

export default class WavedromTimingPlugin extends Plugin {
  async onload(): Promise<void> {
    try {
      this.registerMarkdownCodeBlockProcessor("wavedrom", (src, el, ctx) => this.show(src, el, ctx));
    } catch (e) {
      console.error(e);
      new Notice("WaveDrom Timing Editor: another plugin already renders wavedrom blocks. Disable it and reload.", 10000);
    }
    this.addCommand({
      id: "insert-diagram",
      name: "Insert timing diagram",
      editorCallback: (editor) => {
        const line = editor.getCursor("to").line;
        let body: string | null = null;
        new EditorModal(this.app, TEMPLATE, async (value) => {
          // Saved again before closing: the block is in the note by now.
          if (body !== null) editor.setValue(replaceBlock(editor.getValue(), body, value));
          else {
            const at = insertion(editor.getValue(), line, value);
            editor.replaceRange(at.text, { line: at.line, ch: editor.getLine(at.line).length });
          }
          body = value;
        }, true).open();
      },
    });
    this.addCommand({
      id: "edit-diagram",
      name: "Edit timing diagram at cursor",
      editorCheckCallback: (checking, editor, view) => {
        const line = editor.getCursor().line, block = blockAt(editor.getValue(), line), file = view.file;
        if (!block || !file) return false;
        if (!checking) this.edit(file, block.body, { text: editor.getValue(), lineStart: block.start, lineEnd: block.end });
        return true;
      },
    });
  }

  private show(src: string, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
    const box = el.createDiv({ cls: "wte-view" }), doc = box.ownerDocument;
    // Obsidian keeps this object up to date when the note is renamed; the path alone would go stale.
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    const { picture, notes } = draw(doc, src);

    const edit = () => {
      if (!(file instanceof TFile)) { new Notice("This diagram is not in a note, so it cannot be edited here"); return; }
      this.edit(file, src, ctx.getSectionInfo(el) ?? undefined);
    };
    if (picture) {
      box.append(picture);
      const shown = picture, child = new MarkdownRenderChild(box);
      child.register(attachToolbar(box, picture, [
        { label: "Edit", title: "Edit timing diagram", run: edit },
        { label: "Copy", title: "Copy as picture", run: () => void copyPng(shown).then(() => new Notice("Diagram copied"), (e: Error) => new Notice(`Not copied: ${e.message}`)) },
      ]));
      ctx.addChild(child);
    }
    for (const n of notes) box.createDiv({ cls: "wte-error", text: n });
    if (!picture) {
      const b = box.createEl("button", { text: "Edit", attr: { type: "button" } });
      b.addEventListener("mousedown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); edit(); });
    }
  }

  private edit(file: TFile, source: string, section?: { text: string; lineStart: number; lineEnd: number }): void {
    let old = source, where = section;
    if (file.path !== this.app.workspace.getActiveFile()?.path) new Notice(`This diagram is stored in "${file.basename}"; changes are saved there.`);
    new EditorModal(this.app, source, async (value) => {
      if (this.app.vault.getAbstractFileByPath(file.path) !== file) throw new Error("The note no longer exists");
      // An open note may hold typing which is not on disk yet, so write that first.
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) await leaf.view.save();
      await this.app.vault.process(file, (note) => replaceBlock(note, old, value, where));
      old = value; where = undefined;
    }).open();
  }
}

class EditorModal extends Modal {
  private readonly editor: TimingEditor;
  private readonly info: HTMLElement;
  private done = false;
  private busy = false;
  private inserted = false;

  constructor(app: App, source: string, private readonly save: (value: string) => Promise<void>, private readonly isNew = false) {
    super(app);
    this.modalEl.addClass("wte-modal");
    this.titleEl.setText("Timing diagram");
    const host: Host = {
      preview: (src) => wavedromImage(this.contentEl.ownerDocument, src),
      menu: (e, items) => {
        const menu = new Menu();
        for (const it of items) if (it) menu.addItem((x) => x.setTitle(it.label).setDisabled(!!it.disabled).onClick(it.run)); else menu.addSeparator();
        menu.showAtMouseEvent(e);
      },
      templates: isNew ? TEMPLATES : undefined,
    };
    this.editor = new TimingEditor(this.contentEl.createDiv(), source, host);
    const row = this.contentEl.createDiv({ cls: "wte-actions" });
    this.info = row.createSpan();
    row.createEl("button", { text: "Close" }).addEventListener("click", () => this.close());
    row.createEl("button", { text: isNew ? "Insert and close" : "Save and close", cls: "mod-cta" }).addEventListener("click", () => void this.commit(true));
    // Escape first leaves the current field, tool or selection, then closes. The modal's own scope
    // closes on Escape before later handlers run, so it is replaced.
    this.scope = new Scope();
    this.scope.register([], "Escape", () => { if (!this.editor.escape()) this.close(); return false; });
    // By physical key, so it works with a Thai layout too.
    this.modalEl.addEventListener("keydown", (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyS") return;
      e.preventDefault(); e.stopPropagation();
      void this.commit(false);
    });
  }

  onOpen(): void {
    this.editor.fit();
    this.contentEl.querySelector<HTMLElement>(".wte-editor")?.focus({ preventScroll: true });
  }

  private async commit(close: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      this.editor.commit();
      const value = this.editor.value;
      if ((this.isNew && !this.inserted) || this.editor.dirty) await this.save(value);
      this.inserted = true;
      this.editor.markSaved(value);
      this.info.className = "wte-muted";
      this.info.setText("Saved");
      if (close) { this.done = true; this.close(); }
    } catch (e) { new Notice(`Not saved: ${(e as Error).message}`, 8000); } finally { this.busy = false; }
  }

  close(): void {
    if (!this.done && this.editor.dirty) {
      this.info.empty();
      this.info.className = "wte-error";
      this.info.appendText("Unsaved changes. ");
      this.info.createEl("button", { text: "Discard", cls: "mod-warning" }).addEventListener("click", () => { this.done = true; this.close(); });
      return;
    }
    this.editor.destroy();
    super.close();
  }
}
