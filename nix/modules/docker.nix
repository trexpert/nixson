{ config, lib, ... }:

let
  cfg = config.mod-docker;
in
{
  options.mod-docker = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
    };

    rootless = lib.mkOption {
      type = lib.types.bool;
      default = false;
    };

    users = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
    };

    insecureRegistries = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
    };
  };

  ##########################################################################
  # Docker
  ##########################################################################

  config = {
    virtualisation.docker = {
      enable = cfg.enable;

      rootless = {
        enable = cfg.rootless;
        setSocketVariable = true;
      };

      # Keep containers alive while dockerd itself is restarted.
      liveRestore = true;

      enableOnBoot = true;

      autoPrune = {
        enable = true;
        dates = "weekly";
      };

      daemon.settings = {
        "insecure-registries" = cfg.insecureRegistries;

        # Needed for Docker's NAT / published ports.
        iptables = true;

        # Avoid legacy userspace proxy where kernel NAT is sufficient.
        "userland-proxy" = false;

        # Default containers to no-new-privileges.
        "no-new-privileges" = true;

        # Prevent containers on the default bridge communicating directly.
        icc = false;

        # Avoid unlimited Docker log growth.
        "log-driver" = "local";

        "log-opts" = {
          "max-size" = "20m";
          "max-file" = "5";
        };
      };
    };

    users.users = lib.genAttrs cfg.users (_: {
      extraGroups = [ "docker" ];
    });
  };
}
