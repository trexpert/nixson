{ config, lib, ... }:

let
  cfg = config.mod-resolved;
in
{
  options.mod-resolved = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to enable and configure systemd-resolved.";
    };

    settings.Resolve.LLMNR = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Whether to enable Link-Local Multicast Name Resolution.";
    };

    settings.Resolve.MulticastDNS = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Whether to enable Multicast DNS.";
    };
  };

  config = lib.mkIf cfg.enable {
    services.resolved = {
      enable = true;

      settings.Resolve = {
        inherit (cfg.settings.Resolve) LLMNR MulticastDNS;
      };
    };
  };
}
