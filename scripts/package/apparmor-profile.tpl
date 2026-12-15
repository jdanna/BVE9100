abi <abi/4.0>,
include <tunables/global>

# The deb's AppArmor profile (Ubuntu 24.04 and newer), which lets the program use user namespaces for its sandbox. As
# electron-builder's own, but for the program itself: /opt/BVE-9100/bve-9100 is launcher.sh (scripts/package/linux.mjs).
profile "${executable}" "/opt/${sanitizedProductName}/${executable}-bin" flags=(unconfined) {
  userns,

  # Site-specific additions and overrides. See local/README for details.
  include if exists <local/${executable}>
}
