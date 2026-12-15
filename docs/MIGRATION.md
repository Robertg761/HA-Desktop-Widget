# Upgrading to 4.0

Version 4.0 retains the desktop app's local configuration and upgrades folder Profile Sync to file format version 3. It also adds Cloud Sync, an optional paid alternative to a sync folder that you sign in to with Google or GitHub. Folder Profile Sync stays free and needs no account.

## Back up before upgrading

1. Quit the widget on every computer that uses the shared profile and let the folder provider finish syncing.
2. Copy the shared profile file to a separate location. Keep the original encrypted file if encryption is enabled, and keep its passphrase available.
3. Back up each computer's app user-data directory, including `config.json`, credential storage, and existing recovery backups. Keep these copies private because they may contain credentials or personal configuration. The directory is:
   - Windows: `%APPDATA%\home-assistant-widget`
   - macOS: `~/Library/Application Support/home-assistant-widget`
   - Linux: `~/.config/home-assistant-widget` (or `$XDG_CONFIG_HOME/home-assistant-widget`)

   Settings → Advanced → Show log file shows the log file, not this directory.

4. Upgrade every computer that writes to the same profile before resuming sync. Keep the backups until you have verified the layout, connection, and sync on each computer.

The app also makes local configuration backups before migration/save and keeps profile recovery backups, but a separate pre-upgrade copy is useful if you need to return to 3.x.

## What changes in folder Profile Sync

4.0 reads the 3.x sync file and upgrades it the first time it saves a change. Version 3 of the file stores revisions separately for Quick Access/layout, appearance, alerts, weather, and media. Changes to different sections on two computers can merge. Changes to the same section choose the newer change and preserve a recovery backup.

Each computer keeps its own sync scope. A pull does not replace that scope, and a push leaves unselected sections on the remote side intact. Home Assistant connection/credentials, window geometry, startup settings, desktop pins, hotkeys, the open page, UI scale, and Omarchy theme following stay local.

3.x cannot read version 3 and stops syncing instead of overwriting the file. Update every computer sharing the file. Do not use Sync up from an older app to try to convert it back.

On first sync, review the sections shown in Settings and choose which copy to keep. Sync now merges both sides. Sync up and Sync down deliberately replace the selected side after confirmation. Settings → Advanced → Backups can restore a profile recovery backup. A restore applies locally and then syncs to other computers, so pause sync elsewhere if you need to inspect the result first.

## Companion profiles

Companion profiles preserve this computer's credentials, scale, and Omarchy theme following. Partial profile updates preserve omitted settings and pages. They can include the selected weather source, primary media player, and tile spans. Entity IDs must exist on the destination Home Assistant instance.

Folder sync keeps the active page local. A companion profile or explicit companion page-switch command can select a page, so the two workflows have different page-selection behavior.

## Connection and credential recovery

New connections use Home Assistant browser authorization. Existing long-lived tokens remain supported through **Access token** under Settings → General. The app encrypts saved credentials with the operating system's secure storage when available. An existing plaintext token is encrypted on save; if encryption is unavailable, the token can work for the current session but is omitted from the saved configuration (on Linux with no keyring you can choose **Stay signed in without a keyring**, which keeps the sign-in in an unencrypted file instead; see [SECURITY.md](../SECURITY.md)).

If the app asks you to authorize again or re-enter a token after an upgrade, open Settings → General and reconnect. Use **Access token** in the same page for a long-lived token. Check the Home Assistant URL, network reachability, and whether the authorization or token was revoked. On Linux, check that the session's keyring is available if credentials cannot persist across restarts.

Encrypted credentials are tied to the OS account and its secure storage. Copying `config.json` to another computer does not transfer a working login. A changed keyring or unavailable secure storage can require recovery again; re-entering a token is not a guarantee that the issue cannot recur.

If configuration loading fails, quit the app and preserve the failed file and logs. Restore a known-good local backup on the same computer, then reconnect if needed. Avoid deleting the whole configuration as a first recovery step.

## Returning to 3.x

Quit 4.0 on every participating computer and pause the folder provider before restoring files. Keep a copy of the 4.0 data first. Restore each computer's pre-upgrade local backup and the separate pre-upgrade shared profile copy, then install 3.x and verify it before resuming sync. Do not let a running 4.0 instance immediately upgrade the restored shared file again.

There is no automatic conversion of a version 3 sync file back to the 3.x format. New 4.0 settings may be ignored by 3.x, and OS-encrypted credentials may still require a new login. Recovery backups created in 4.0 are intended for 4.0's restore flow.

## What looks or behaves differently

Saved Follow Omarchy theme choices are preserved when upgrading. New profiles follow the palette by default. If an earlier 4.0 beta already switched this on despite your opt-out, turn it off again under Settings → Appearance; the previous choice cannot be recovered from the migrated value.

- **Closing hides the widget.** The title-bar X, Ctrl+W (Cmd+W on macOS) and Alt+F4 hide the widget to the system tray and it keeps running; in 3.x the X quit it. Choose Quit from the tray menu (or the app menu on macOS) to exit.
- **Offline devices can notify you.** A State Change alert now also tells you when its entity has been unavailable or unknown for 30 seconds, at most once every 15 minutes for each entity. Turn off **Notify when unavailable or unknown** on an alert to keep the old behavior.
- **Windows without frosted glass draws a solid panel.** Frosted glass needs Windows 11 version 22H2 or later; Windows 10 and older Windows 11 builds show the solid panel instead of a thin tint.
- **The product name is HA Desktop Widget everywhere**, including the window, the installer, the Windows shortcuts and notifications.

## What 4.0 does not include

Stable 4.0 keeps the regular tray. Live tray values were available only in numbered beta builds at the time; later releases have them in every build.
