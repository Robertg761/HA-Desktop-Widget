# Right now's place is stored as the page it follows

Right now can be moved along the page strip like any page, but it is not a stored page: older apps, the Omarchy bar, Home Assistant profiles and profile sync all read `customTabs` as the person's own pages. So its place is kept beside them in `rightNowPageAfter`, in the same sync section (`quickAccessLayout`), settings file, HA profile and Undo history as `customTabs`: a page id puts it after that page, `''` before every page, and none (or a page that no longer exists) after every page, which is where it has always been.

## Considered options

- **An entry in `customTabs`**: every older app, the Omarchy bar and Home Assistant would show it as an empty page called "right-now".
- **An index among the pages**: adding or deleting a page before it would shift Right now along with the pages.
- **A flag on a page record**: page records are rebuilt with known fields only, so any older app's next save would drop it.

## Consequences

- Deleting the page Right now follows re-anchors it to the page before, so it does not jump.
- A synced or HA-pushed layout whose pages lack that id puts Right now back at the end.
- A new page is added after the person's last page, so with Right now at the end (the default) it stays after every page.
