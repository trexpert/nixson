{ config, lib, ... }:

let
  cfg = config.mod-routing;
  interface = config.mod-networking.interface or null;
  gateway = config.mod-networking.gateway or null;

  parseRoute = route:
    let
      parts = lib.splitString "/" route;
    in
    {
      address = builtins.elemAt parts 0;
      prefixLength = lib.toInt (builtins.elemAt parts 1);
      via = gateway;
    };
in
{
  options.mod-routing = {
    enable = lib.mkEnableOption "static IPv4 routes";

    routes = lib.mkOption {
      type = lib.types.listOf (lib.types.strMatching "[0-9]{1,3}(\\.[0-9]{1,3}){3}/([0-9]|[1-2][0-9]|3[0-2])");
      default = [ ];
      example = [ "10.231.231.0/24" ];
      description = "Static IPv4 destination networks in CIDR notation routed through the configured gateway.";
    };
  };

  config = lib.mkIf (cfg.enable && cfg.routes != [ ]) {
    assertions = [
      {
        assertion = interface != null;
        message = "mod-networking.interface is required when static routes are configured";
      }
      {
        assertion = gateway != null;
        message = "mod-networking.gateway is required when static routes are configured";
      }
    ];

    networking.interfaces = lib.optionalAttrs (interface != null && gateway != null) {
      ${interface}.ipv4.routes = map parseRoute cfg.routes;
    };
  };
}
