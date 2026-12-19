type ModuleIconProps = {
  moduleId: string;
};

const iconPaths: Record<string, string> = {
  apparmor: 'M12 3 5 6v5c0 4.6 2.9 8.1 7 10 4.1-1.9 7-5.4 7-10V6l-7-3Zm-3 9 2 2 4-5',
  audit: 'M4 5h16v14H4V5Zm4 4h8M8 13h5M8 17h3',
  'auto-upgrade': 'M12 3v4l3-3m-3 3L9 4m10 8a7 7 0 1 1-2.1-5M12 11v6m-3-3 3 3 3-3',
  'cpu-isolation': 'M8 8h8v8H8V8Zm-4 3h4m8 0h4M4 15h4m8 0h4M11 4v4m4-4v4m-4 8v4m4-4v4',
  docker: 'M4 11h14c0 5-3 8-8 8-4 0-6-2-6-5v-3Zm2-3h3v3H6V8Zm4 0h3v3h-3V8Zm0-4h3v3h-3V4Zm4 4h3v3h-3V8Zm4 3 2-2',
  firewall: 'M4 20h16v-5h-4v-4h4V6H4v5h4v4H4v5Zm4-14v5m4-5v9m4-9v5M8 15v5m4-5v5m4-5v5',
  grub: 'M5 4h14v16H5V4Zm3 4h8m-8 4h5m-5 4h3',
  harden: 'M7 11V8a5 5 0 0 1 10 0v3m-11 0h12v10H6V11Zm6 4v3',
  'harden-kernel': 'M12 3c4 0 7 3 7 7s-3 8-7 11c-4-3-7-7-7-11s3-7 7-7Zm0 4v10m-4-5h8',
  journal: 'M6 3h12v18H6V3Zm3 5h6m-6 4h6m-6 4h4',
  libvirt: 'M12 3 4 8v8l8 5 8-5V8l-8-5Zm0 0v8m-8-3 8 3 8-3m-8 3v10',
  networking: 'M5 8a10 10 0 0 1 14 0m-11 3a6 6 0 0 1 8 0m-5 4a2 2 0 0 1 2 0m-1 4h.01',
  niri: 'M4 4h7v7H4V4Zm9 0h7v4h-7V4Zm0 6h7v10h-7V10ZM4 13h7v7H4v-7Z',
  nix: 'm12 3 2.3 4H19l-2.3 4 2.3 4h-4.7L12 21l-2.3-4H5l2.3-4L5 9h4.7L12 3Z',
  openssh: 'M8 11V8a4 4 0 0 1 8 0v3m-9 0h10v10H7V11Zm5 4v2',
  'qemu-guest': 'M4 5h16v13H4V5Zm5 16h6m-3-3v3M8 9h8v5H8V9Z',
  resolved: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  swap: 'M4 8h14l-3-3m3 3-3 3M20 16H6l3 3m-3-3 3-3',
  tmux: 'M4 5h16v14H4V5Zm0 4h16M9 9v10m3-7 2 2-2 2',
  wireguard: 'M7 14a5 5 0 1 1 4 4l-3 3H4v-4l3-3Zm4-4h.01',
};

const fallbackPath = 'M4 5h16v14H4V5Zm4 4h8m-8 4h8m-8 4h5';

export function ModuleIcon({ moduleId }: ModuleIconProps) {
  return (
    <svg className="module-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={iconPaths[moduleId] ?? fallbackPath} />
    </svg>
  );
}
