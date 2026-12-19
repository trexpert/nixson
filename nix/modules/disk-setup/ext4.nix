{ config, lib, ... }:

let
  cfg = config.mod-ext4;
in
{
  options.mod-ext4 = {
    enable = lib.mkEnableOption "single-disk ext4 layout";

    device = lib.mkOption {
      type = lib.types.str;
      default = "/dev/nvme0n1";
      description = "Target disk used by disko.";
    };

    espSize = lib.mkOption {
      type = lib.types.str;
      default = "1024M";
      description = "EFI System Partition size.";
    };
  };

  config = lib.mkIf cfg.enable {
    disko.devices.disk.main = {
      type = "disk";
      device = cfg.device;
      content = {
        type = "gpt";
        partitions = {
          ESP = {
            size = cfg.espSize;
            type = "EF00";
            content = {
              type = "filesystem";
              format = "vfat";
              mountpoint = "/boot";
              mountOptions = [ "umask=0077" ];
            };
          };
          root = {
            size = "100%";
            content = {
              type = "filesystem";
              format = "ext4";
              mountpoint = "/";
            };
          };
        };
      };
    };
  };
}
