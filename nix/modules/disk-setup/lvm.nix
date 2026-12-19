{ config, lib, ... }:

let
  cfg = config.mod-lvm;
in
{
  options.mod-lvm = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "single-disk LVM layout";
    };

    device = lib.mkOption {
      type = lib.types.str;
      default = "/dev/sda";
      description = "Target disk used by disko.";
    };

    espSize = lib.mkOption {
      type = lib.types.str;
      default = "1024M";
      description = "EFI System Partition size.";
    };
  };

  config = lib.mkIf cfg.enable {
    boot.initrd.services.lvm.enable = true;

    disko.devices = {
      disk.main = {
        type = "disk";
        device = cfg.device;
        content = {
          type = "gpt";
          partitions = {
            BIOS = {
              size = "1M";
              type = "EF02";
            };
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
                type = "lvm_pv";
                vg = "pool";
              };
            };
          };
        };
      };

      lvm_vg.pool = {
        type = "lvm_vg";
        lvs.root = {
          size = "100%FREE";
          content = {
            type = "filesystem";
            format = "ext4";
            mountpoint = "/";
          };
        };
      };
    };
  };
}
