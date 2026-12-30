# Control HA Desktop Widget from other apps

Try `hadw://search` in your launcher's Open URL action. It starts the widget if needed, brings it forward and opens Command Search. Run the installed app once first. If your desktop asks which application should open the link, choose HA Desktop Widget. A portable Windows copy uses the command line.

## Commands

Send one command at a time. Pass a flag to the widget executable, or open the corresponding URL with the operating system.

| URL                               | CLI flag                            | Result                                                     |
| --------------------------------- | ----------------------------------- | ---------------------------------------------------------- |
| `hadw://show`                     | `--show`                            | Bring the widget forward                                   |
| `hadw://hide`                     | `--hide`                            | Hide it in the tray                                        |
| `hadw://toggle`                   | `--toggle`                          | Show or hide it, or toggle raising it on the desktop layer |
| `hadw://search`                   | `--search`                          | Open Command Search                                        |
| `hadw://page/Living%20Room`       | `--page="Living Room"`              | Switch to a page by ID or name                             |
| `hadw://right-now`                | `--right-now`                       | Show Right now if enabled                                  |
| `hadw://entity/toggle/light.desk` | `--entity-action=toggle/light.desk` | Toggle a light after opting in                             |

Use the exact page ID or the name as displayed, including capitalization. An ID takes priority. A missing or ambiguous name leaves the page unchanged. Percent-encode spaces and non-ASCII characters in a URL. Use ordinary text for a CLI name. Page targets are one segment, up to 256 characters, without slashes, backslashes, control characters, `%`, `?` or `#`. Links take no query or fragment.

On macOS, use `open 'hadw://show'` or run the executable directly for flags.

```sh
"/Applications/HA Desktop Widget.app/Contents/MacOS/HA Desktop Widget" --page="Living Room"
```

On Windows, run the following in PowerShell from the folder containing the app.

```powershell
& '.\HA Desktop Widget.exe' --search
Start-Process 'hadw://toggle'
```

On Linux, try `xdg-open 'hadw://search'`. For flags use `home-assistant-widget --search` on Debian or RPM installations, `ha-desktop-widget --search` on Arch or `~/.local/bin/ha-desktop-widget --search` for the AppImage. Settings → Hotkeys shows the command for your installation.

## Device permissions

**Entity actions are off by default.** In Settings → Advanced → External automation, enable **Allow external entity actions** and save. This choice stays on this computer. It covers both links and flags. Any website or application that can open a link can request an action. Enable it only if you are comfortable giving that access, including any automations triggered by lights or fans. Never put a token or password in a link.

| Entity domain            | Accepted actions                | Confirmation |
| ------------------------ | ------------------------------- | ------------ |
| `light`, `fan`           | `toggle`, `turn_on`, `turn_off` | None         |
| `switch`                 | `toggle`, `turn_on`, `turn_off` | Every time   |
| `button`, `input_button` | `press`                         | Every time   |
| `cover`                  | `open`, `close`                 | Every time   |

For example, `hadw://entity/close/cover.blinds` asks before closing the blinds. Check the action and entity ID before confirming. All other combinations, including lock, alarm, script and arbitrary service calls, are refused. Use one lowercase Home Assistant entity ID. The older Omarchy flag with a bare ID remains specific to the bar.

These commands are one-way. The launcher's exit code does not report device state or success. On startup the widget keeps the latest navigation and latest device request while loading. A device request expires after 30 seconds, including confirmation time. A running widget drops requests received while disconnected. Missing and unavailable devices cannot be controlled.

## Launcher recipes

### Raycast and Alfred

Save this executable shell script in a Raycast Script Commands directory. For an Alfred workflow, connect a keyword to a Run Script action using the same `open` line.

```sh
#!/bin/sh
# @raycast.schemaVersion 1
# @raycast.title Open Living Room
# @raycast.mode silent
open 'hadw://page/Living%20Room'
```

### Apple Shortcuts

Add a **URL** action with `hadw://right-now`, followed by **Open URLs**. Assign a keyboard shortcut to the shortcut.

### Stream Deck

Drag **System → Website** onto a key and paste `hadw://toggle` into the URL field. If the action accepts only web addresses, use **System → Open** with a shortcut that launches the widget with `--toggle`.

### PowerToys Run and AutoHotkey

In PowerToys Run, paste `> explorer.exe "hadw://search"` and press Enter. For AutoHotkey v2, this binds Windows+Alt+H to the widget.

```ahk
#!h::Run "hadw://toggle"
```

### Waybar and Polybar

Add `custom/hadw` to a Waybar module list and put this entry in the configuration object. Left-click toggles the widget and right-click opens Command Search.

```jsonc
"custom/hadw": {
  "format": "HA",
  "on-click": "xdg-open hadw://toggle",
  "on-click-right": "xdg-open hadw://search"
}
```

For Polybar, add `hadw` to a module list and define it as follows.

```ini
[module/hadw]
type = custom/text
format = HA
click-left = xdg-open hadw://toggle
click-right = xdg-open hadw://search
```
