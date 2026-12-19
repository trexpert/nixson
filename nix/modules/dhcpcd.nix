{ config, pkgs, lib, ...}:

{
    networking.dhcpcd = {
      enable = true;
      setHostname = false;
    };
}