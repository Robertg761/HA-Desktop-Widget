#!/bin/bash

# electron-builder's after-remove script, with three changes for rpm (electron-builder.yml).
#
# rpm runs this script after an upgrade as well, once the new version is in place. Its argument is
# the number of versions that stay installed: 1 on an upgrade, 0 when the package is removed. The
# stock script takes no notice, so every upgrade removed the '${executable}' command that the new
# version had just set up, and key bindings that call it stopped working.
if [ "$1" != "0" ]; then
    exit 0
fi

# Delete the link to the binary
# update-alternatives --remove <name> <path>: 'path' must be the registered alternative binary,
# not the generic symlink — see https://man7.org/linux/man-pages/man1/update-alternatives.1.html
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

# Remove and unload apparmor profile.
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  # Unload the profile from the running kernel before deleting the file so the
  # policy is not left enforced until the next reboot.  Mirror the chroot guard
  # used in the after-install script — live AppArmor operations are not
  # meaningful inside a chroot.
  # https://wiki.debian.org/AppArmor/HowToUse
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

# The after-install script links the command itself where update-alternatives is not installed, as
# on a fresh openSUSE Tumbleweed. If it has been installed since, the removal above went to
# update-alternatives, which has no record of that link. The app is gone by now, so a link left
# behind points at nothing.
if [ -L '/usr/bin/${executable}' ] && [ ! -e '/usr/bin/${executable}' ]; then
    rm -f '/usr/bin/${executable}'
fi

# rpm removes the files it installed but not the folders that held them.
if [ -d '/opt/${sanitizedProductName}' ]; then
    find '/opt/${sanitizedProductName}' -depth -type d -empty -delete
fi
