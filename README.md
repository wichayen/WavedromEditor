# WaveDrom Timing Editor for Obsidian

Edit `wavedrom` code blocks by dragging edges, in the style of a timing analysis tool. Delays move
the edges they drive, and setup/hold checks show their margin.

## Try it in wave-vault

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm run install-demo
```

In Obsidian: **Open folder as vault**, select `wave-vault`, then choose **Trust author and enable
plugins**. Start with *Start Here.md*.

## Install in another vault

Without building: download `main.js`, `manifest.json` and `styles.css` from the
[latest release](https://github.com/wichayen/WavedromEditor/releases/latest) into
`<vault>/.obsidian/plugins/wavedrom-timing-editor/`, then enable the plugin in Obsidian.

From source, after `npm run build`, with your own path:

```powershell
npm run install-demo -- "C:\path\to\vault"
```

Then enable **WaveDrom Timing Editor** in *Settings > Community plugins*. Disable any other plugin
that renders `wavedrom` blocks: Obsidian allows only one.

## Use

- **New diagram:** run the command *Insert timing diagram*; start from a template or an empty one.
- **Existing diagram:** hover over it and click *Edit*, or put the cursor in the code block and run
  *Edit timing diagram at cursor*. The same toolbar zooms, fits and copies the diagram as a picture.

| To do this | Do this |
|---|---|
| Move an edge | Drag it, use the arrow keys, or type its time. Shift+drag moves everything after it too |
| Move an edge placed by a delay | Drag it the same way: the delay's min and max change by the same amount |
| Set a level or value | Drag across cells, then press `0` `1` `Z` `X` `B` or a state button; or pick the button first and draw |
| Edit a name or bus label | Double-click it; Tab goes to the next one |
| One bus value per cycle | Label a longer value `D7..D0` or `0x10..0x1F` |
| Add a delay | *Delay*, click the cause edge, then the edge it moves; type min and max |
| Check setup or hold | *Setup* or *Hold*, click the data and clock edges; type the required time |
| Change a clock | Click its name; set period or frequency, offset and duty cycle |
| Insert or delete time | Drag on the time axis, then *Insert* or *Delete* |
| Move, copy or group a lane | Drag its name; Ctrl+D; right-click |
| Reuse a datasheet value | *+ Variable*, then use its name in any Min or Max |
| Edit the source | *Code*; the diagram follows while you type |
| Save | Ctrl+S, or *Save and close* |

Time fields take formulas and units: `tCO + 0.5`, `max(tAA, tOE)`, `200ps`, `100MHz`. A name gives
its row's min in a Min field and its max in a Max field; `tCO.min` and `tCO.max` pick one.

The default size in notes is a CSS variable, for a snippet: `.wte-view { --wte-zoom: fit; }`
(`auto`, `fit` or a percentage such as `150%`).

## Timing rules

- The gray zone on an edge runs from its earliest to its latest time.
- If several delays drive one edge, the latest one wins. Dragging the edge changes that delay only, so
  the edge stops where the next delay holds it. It also stops at its cause.
- Dragging keeps the names in a formula and adds a constant: `tCO` becomes `tCO + 1.5`.
- Margin is the guaranteed (worst-case) separation minus the required time. Uncertainty that both
  edges inherit from the same source is not counted twice.
- Clocks are ideal: no jitter or skew.

This is a documentation aid, not a replacement for static timing sign-off.

## File format

Blocks stay valid WaveJSON. Exact times, relations and variables are stored in `timing` keys, which
WaveDrom ignores, so other viewers show the same diagram with edges rounded down to their cell.

- Your own formatting is kept until the diagram is changed with the mouse; then the block is
  rewritten and comments in it are lost (the editor says so, and Ctrl+Z brings them back).
- Diagrams without `timing` are drawn by WaveDrom itself.
- `reg` and `assign` diagrams, and waves using `<...>`, are edited as code with a WaveDrom preview.
- If a note has several identical blocks and it is not clear which one is meant, saving is refused.

## Develop

Run the tests:

```powershell
npm test
```

Rebuild on every change:

```powershell
npm run dev
```

Bundles [WaveDrom](https://github.com/wavedrom/wavedrom) (MIT) and its dependencies; their licences
are at the top of the built `main.js`.
