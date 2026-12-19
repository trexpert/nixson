{ config, lib, options, ... }:

let
  cfg = config.mod-firewall;

  portSpec = lib.types.submodule {
    options = {
      protocol = lib.mkOption { type = lib.types.enum [ "tcp" "udp" ]; };
      port = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; };
      from = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; };
      to = lib.mkOption { type = lib.types.nullOr lib.types.port; default = null; };
    };
  };
  wireguardEnabled = options ? mod-wireguard && config.mod-wireguard.enable;
  opensshEnabled = options ? mod-openssh && config.mod-openssh.enable;
  allowedPorts = cfg.allowedPorts ++ lib.optional wireguardEnabled {
    protocol = "udp";
    port = config.mod-wireguard.port;
    from = null;
    to = null;
  };
  singlesFor = protocol:
    map (entry: entry.port) (builtins.filter
      (entry: entry.protocol == protocol && entry.port != null)
      allowedPorts);
  rangesFor = protocol:
    map (entry: { inherit (entry) from to; }) (builtins.filter
      (entry: entry.protocol == protocol && entry.from != null && entry.to != null)
      allowedPorts);
in
{
  options.mod-firewall = {
    enable = lib.mkEnableOption "nftables firewall";
    allowedPorts = lib.mkOption {
      type = lib.types.listOf portSpec;
      default = [ ];
      example = [
        { protocol = "tcp"; port = 443; }
        { protocol = "udp"; from = 50000; to = 50100; }
      ];
    };
  };

  config = lib.mkIf cfg.enable {
    networking.nftables.enable = true;
    networking.firewall = {
      enable = true;
      allowedTCPPorts = singlesFor "tcp"
        ++ lib.optional (opensshEnabled && !wireguardEnabled) config.mod-openssh.port;
      allowedUDPPorts = singlesFor "udp";
      allowedTCPPortRanges = rangesFor "tcp";
      allowedUDPPortRanges = rangesFor "udp";
      interfaces = lib.optionalAttrs (opensshEnabled && wireguardEnabled) {
        ${config.mod-wireguard.interface}.allowedTCPPorts = [ config.mod-openssh.port ];
      };
      allowPing = false;
      logRefusedConnections = true;
      logRefusedPackets = false;
      checkReversePath = "loose";
      logReversePathDrops = true;
      trustedInterfaces = [ ];
    };
  };
}
