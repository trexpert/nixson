{ config, pkgs, lib, ...}:

{
  boot.loader.grub = {
    enable = true;
    efiSupport = false;
    configurationLimit = 5;
  };
}


