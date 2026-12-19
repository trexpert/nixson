{ config, pkgs, lib, ...}:

{
    # 1. Load network drivers for the initial boot stage (initrd)
    boot.initrd.availableKernelModules = [ "r8169" "e1000e" ]; # Adjust these modules for your network adapter

    boot.initrd = {
      # 2. Enable systemd in the initrd
      systemd.enable = true;

      network = {
        enable = true;
        # 3. Configure the SSH server for early boot
        ssh = {
          enable = true;
          port = 2222; # Use port 2222 to avoid conflicts with OpenSSH after boot

          # Add the public SSH keys authorized to connect
          authorizedKeys = [
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
          ];

          # Path to the initrd host keys (generated automatically at build time)
          hostKeys = [ "/etc/secrets/initrd_edd25519_key" ];
        };
      };
    };
}