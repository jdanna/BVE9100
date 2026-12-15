// electron-builder's settings: npm run package makes the package for the system it runs on, in desktop/dist.
//
//   macOS     BVE-9100-<version>-mac-arm64.dmg (Apple Silicon)
//   Windows   BVE-9100-<version>-windows-x64-setup.exe, for the current user, in %LOCALAPPDATA%\Programs\bve-9100
//             (the npm package name)
//   Linux     BVE-9100-<version>-linux-x64.AppImage and .deb (installs in /opt/BVE-9100), both with every library the app
//             uses (scripts/package/linux.mjs)
//
// npm run vendor first puts the emulator, its page, a new machine and ffmpeg in resources/<platform>-<arch>/. The app keeps
// its own machine with the user's data, on a Mac in ~/Library/Application Support/BVE-9100/machine. Neither the installer
// nor the uninstaller touch it.
//
// Mac: signed "ad hoc", which is enough for this Mac. To give it to others, set CODESIGN_IDENTITY to a Developer ID and have
// Apple notarize the result; without that, macOS blocks a downloaded copy until the user allows it in Privacy & Security.
//
// Twin: electron-builder.yml in https://github.com/jdanna/MaxineStudio, with the same targets.
const identity = process.env.CODESIGN_IDENTITY || '-'
const resources = (target) => [
  { from: `resources/${target}/emulator`, to: 'emulator' },
  { from: `resources/${target}/bin`, to: 'bin' }
]

module.exports = {
  appId: 'tools.retrograde.bve9100',
  productName: 'BVE-9100',
  copyright: '',
  directories: { output: 'dist', buildResources: 'resources' },
  files: ['out/**', 'package.json'],
  asar: true,
  npmRebuild: false,
  publish: null,
  mac: {
    target: [{ target: 'dmg', arch: ['arm64'] }],
    icon: 'icon.icns',
    category: 'public.app-category.video',
    minimumSystemVersion: '12.0',
    identity,
    hardenedRuntime: identity !== '-',
    ...(identity === '-' ? {} : { entitlements: 'entitlements.plist', entitlementsInherit: 'entitlements.plist' }),
    extraResources: resources('darwin-arm64')
  },
  dmg: { artifactName: 'BVE-9100-${version}-mac-arm64.${ext}', title: 'BVE-9100 ${version}' },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'icon.ico',
    executableName: 'BVE-9100',
    extraResources: resources('win32-x64')
  },
  nsis: {
    artifactName: 'BVE-9100-${version}-windows-x64-setup.${ext}',
    oneClick: true,
    perMachine: false,
    shortcutName: 'BVE-9100',
    uninstallDisplayName: 'BVE-9100',
    createDesktopShortcut: 'always',
    deleteAppDataOnUninstall: false,
    include: '../scripts/package/installer.nsh'
  },
  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }],
    executableName: 'bve-9100',
    icon: 'icon.png',
    category: 'AudioVideo;Video',
    description: 'Sony BVE-9100 video editor',
    maintainer: "Joey D'Anna",
    vendor: 'retrograde.tools',
    synopsis: 'Sony BVE-9100 video editor',
    extraResources: [...resources('linux-x64'), { from: 'icon.png', to: 'icon.png' }]
  },
  appImage: { artifactName: 'BVE-9100-${version}-linux-x64.${ext}' },
  // The static AppImage runtime (type2-runtime 20251108), which needs no libfuse2 on the system. The default needs it.
  toolsets: { appimage: '1.0.3' },
  deb: {
    artifactName: 'BVE-9100-${version}-linux-x64.${ext}',
    packageName: 'bve-9100',
    appArmorProfile: '../scripts/package/apparmor-profile.tpl'
  },
  afterPack: async (context) => {
    if (context.electronPlatformName === 'linux') await (await import('../scripts/package/linux.mjs')).afterPack(context)
  }
}
