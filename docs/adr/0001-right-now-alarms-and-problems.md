# 1. Alarms and problems on the Right now page

Date: 2026-12-02. Status: accepted (Robert, in the design interview for the Right now safety
group).

## Context

The Right now page (`src/right-now.js`) builds itself from the live states: lights left on, what
is playing, timers, open doors, unlocked locks, low batteries and offline devices. A smoke, carbon
monoxide, gas or leak sensor that was on never appeared on it, which is the one thing a person
most needs to see.

Binary sensors with the `problem` and `tamper` device classes are much more common. Many
integrations add one per device, often as a diagnostic entity, and "on" means "look at this
device", not "danger now".

The page only helps when it is open, and nothing marks it from another page.

## Decision

1. **Two groups, not one.**
   - **Alarms** come first on the page, with a red chip: binary sensors with the device class
     `smoke`, `carbon_monoxide`, `gas`, `heat`, `moisture` (a leak) or `safety` that are on, and an
     alarm panel whose state is `triggered`.
   - **Problems** sit among what needs a hand, after Unlocked and before Low battery, with a chip in
     the warning colour: binary sensors with the device class `problem` or `tamper` that are on.
   - Both keep diagnostic entities, as Low battery already did. Hidden and disabled entities stay
     off, as everywhere on the page.
2. **A red dot on the Right now tab.** While any alarm is going off, the tab carries a red dot
   with the number of alarms, whichever page is shown. Problems do not light it. Nothing switches
   pages by itself. The dot counts the same alarms the page lists (`findRightNowAlarms`), and is
   only there while the Right now page is turned on in Settings.

## Considered and rejected

- **One "Alarms" group for all eight classes** (the paused first draft). A printer's paper jam or
  a sensor's tamper switch would sit in the same red group as a smoke alarm, and would teach people
  to ignore it.
- **Alarms only, leaving problem and tamper sensors off.** They are real "needs a look" items, the
  same kind as a low battery or an offline device.
- **Switching to the Right now page when an alarm starts.** It takes the window over from what the
  person was doing; alert rules and pop-up cards are the tools for interrupting.
- **The page alone, without a dot.** An alarm would go unseen unless the page happened to be open.

## Consequences

- An alarm is seen from any page without any setup, which alert rules need.
- The dot needs the alarms worked out while another page is shown. Only changes to binary sensors
  and alarm panels start that, at most once every 150 ms.
- A binary sensor of the `lock` device class that is on (unlocked) is still not on the page; that
  is a separate gap, left out of this decision.
