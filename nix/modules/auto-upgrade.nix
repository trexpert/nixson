{ config, lib, ... }:

let
  cfg = config.mod-auto-upgrade;
in
{
  options.mod-auto-upgrade = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to enable unattended system upgrades.";
    };

    automaticReboot = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Permit automatic reboot after unattended upgrades.";
    };
  };

  config = lib.mkIf cfg.enable {
    system.autoUpgrade = {
      enable = true;
      dates = "daily";

      # Avoid every machine hitting upstream simultaneously.
      randomizedDelaySec = "45min";

      allowReboot = cfg.automaticReboot;
    };
  };
}
