{ config, lib, pkgs, ... }:

{
    ##########################################################################
    # Users / privilege boundaries
    ##########################################################################

    # All users/password state must come from NixOS configuration.
    users.mutableUsers = false;

    # sudo only for wheel members.
    security.sudo = {
      enable = true;
      execWheelOnly = true;
      wheelNeedsPassword = true;
    };

    systemd.coredump.enable = false;
    boot.tmp.cleanOnBoot = true;

    services.printing.enable = false;
    services.avahi.enable = false;
}
