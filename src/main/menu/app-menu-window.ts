import { labeledAppMenuRole } from './labeled-app-menu-role'

export function createAppWindowMenu(
  label: string,
  isMac: boolean
): Electron.MenuItemConstructorOptions {
  return {
    label,
    submenu: [
      {
        ...labeledAppMenuRole('minimize', 'menu.minimize', 'Minimize'),
        // Keep Ctrl+M available to terminals without registering an empty shortcut.
        ...(isMac ? {} : { registerAccelerator: false })
      },
      labeledAppMenuRole('zoom', 'menu.zoom', 'Zoom')
    ]
  }
}
