{ config, pkgs, lib, ...}:

{
  swapDevices = [
    {
      device = "/var/lib/swapfile";
      size = 2048;
    }
  ];
}


