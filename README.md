<img src="assets/icon.png" width="96" align="right" alt="bruma icon">

# bruma

a yellow post-it that sits on top of your screen and doesn't go away. that's it.

I kept forgetting stuff I said I'd "write down later", so I made this. no account, no internet, notes stay on your computer.

**[download (mac / windows / linux)](../../releases/latest)**

<img src="docs/images/english.png" width="360" alt="bruma with some post-its">

## what it does

- stays on top of everything (fullscreen too). you can turn that off
- the little face spits out a blank post-it every time you open it
- drag post-its anywhere on the board, or drag them out onto your desktop
- reminders ("in 1 hour", "this afternoon", whatever)
- 4 tabs: important, to do, daily, study
- colors = how important: green < yellow < orange < red
- you can slice old notes in half with the mouse (hold until you get the knife, then swipe). undo works
- mini mode: folds into a tiny post-it with how many tasks are left
- search, undo, export to markdown
- english and spanish

## install

**mac:** open the `.dmg`, drag bruma to Applications. it's signed so it just opens.

**windows:** run `_x64-setup.exe` (normal PCs) or `_arm64-setup.exe` (ARM laptops, VMs on a mac). if windows says "protected your PC" click *more info → run anyway* (I didn't pay for a windows certificate). checksums are in `SHA256SUMS-windows-linux.txt`.

**linux:** AppImage (`chmod +x` it), `.deb` or `.rpm`.

## shortcuts

mac uses ⌘, windows/linux use Ctrl.

| | |
|---|---|
| show / hide from anywhere | ⌘⇧B |
| new note | ⌘N |
| search | ⌘F |
| tabs | ⌘1 to ⌘4 |
| undo | ⌘Z |
| mini mode | Esc |
| always on top on/off | ⌘⇧T |
| export | ⌘⇧E |
| quit | ⌘Q |

## where are my notes

- mac: `~/Library/Application Support/Bruma/notes.json`
- windows: `%APPDATA%\Bruma\notes.json`
- linux: `~/.config/Bruma/notes.json`

there's also a `notes.json.bak` next to it. if the file breaks bruma loads the backup.

## run it yourself

tauri 2 + react + vite. you need node 22+ and rust.

```
npm install
npm run dev
npm test
```

`npm run dist` builds the mac dmg. windows/linux get built by github actions when I push a `v*` tag.

## license

GPL-3.0. use it, change it, share it, but keep it open.
the name "bruma", the icon and the face are mine though, so if you make your own version give it another name ([TRADEMARKS.md](TRADEMARKS.md)).

bugs → [issues](../../issues). security stuff → [SECURITY.md](SECURITY.md).
