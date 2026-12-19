{ config, lib, pkgs, ... }:

let
  cfg = config.mod-libvirt;
in
{
  options.mod-libvirt = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    rootless = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    manager = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    users = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
    };
  };

  config = lib.mkIf cfg.enable {
    virtualisation.libvirtd = {
      enable = true;

      qemu = {
        package = pkgs.qemu_kvm;
        runAsRoot = !cfg.rootless;
        swtpm.enable = true;
      };
    };

    virtualisation.spiceUSBRedirection.enable = true;

    boot.extraModprobeConfig = ''
      options kvm_intel nested=1
    '';

    programs.virt-manager.enable = cfg.manager;

    environment.sessionVariables = {
      LIBVIRT_DEFAULT_URI = "qemu:///system";
    };

    users.users = lib.genAttrs cfg.users (_: {
      extraGroups = [ "libvirtd" ];
    });
  };
}
